import { receipt, issued } from "../history.js";
import type { HabitInverse } from "../../../shared/discipline.js";
import { and, between, desc, eq, gt, sql } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import {
  editable,
  everyDay,
  firstDay,
  localDay,
  untilTomorrow,
  shift,
  snapshot,
  status,
  versionAt,
  type DisciplineRequest,
  type Habit,
  type Change,
} from "../../../shared/discipline.js";
import type { createDatabase } from "../database/database.js";
import { sessions, settings } from "../owner/schema.js";
import { days, habits, history, versions } from "./schema.js";

const initial = [
  "الاستيقاظ بين الساعة 07:00 و08:00 صباحًا",
  "الصلاة",
  "الرياضة",
  "النظافة الشخصية",
  "App Block",
];

export async function loadHabits(
  db: MySql2Database,
  year: number,
  through = year,
) {
  const list = new Map<number, Habit>();
  const rows = await db
    .select({ id: habits.id, start: habits.start, last: habits.last })
    .from(habits)
    .orderBy(habits.id);
  for (const row of rows) list.set(row.id, { ...row, versions: [], done: [] });
  const schedule = await db
    .select()
    .from(versions)
    .orderBy(versions.from, versions.id);
  for (const { habitId, from, name, mask } of schedule)
    list.get(habitId)!.versions.push({ from, name, mask });
  // Include neighbouring dates for weeks that straddle a year boundary.
  const marks = await db
    .select()
    .from(days)
    .where(
      and(
        eq(days.completed, 1),
        between(
          days.day,
          shift(year + "-01-01", -6),
          shift(through + "-12-31", 6),
        ),
      ),
    )
    .orderBy(days.day);
  for (const mark of marks) list.get(mark.habitId)!.done.push(mark.day);
  return [...list.values()].filter((h) => !h.last || h.last >= h.start);
}

async function add(
  db: MySql2Database,
  today: string,
  name: string,
  mask: number,
) {
  const start = today < firstDay ? firstDay : today;
  const [result] = await db.insert(habits).values({ start });
  const habitId = result.insertId;
  await db.insert(versions).values({ habitId, from: start, name, mask });
  await db.insert(history).values({ habitId, day: today, operation: "create" });
}
const canonical = (s: string) =>
  s.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();

async function apply(
  db: MySql2Database,
  list: Habit[],
  year: number,
  today: string,
  c: Change,
) {
  if (
    "name" in c &&
    list.some(
      (h) =>
        !h.last &&
        (c.kind === "create" || h.id !== c.id) &&
        canonical(h.versions.at(-1)!.name) === canonical(c.name),
    )
  )
    return "DUPLICATE";
  if (c.kind === "create") return add(db, today, c.name, c.mask);
  const h = list.find((item) => item.id === c.id);
  if (!h) return "INVALID";
  const habitId = h.id;
  if (c.kind === "mark") {
    const state = status(h, c.day, today);
    if (!c.day.startsWith(year + "-") || !editable(state)) return "INVALID";
    if ((state === "done") === c.done) return;
    const completed = Number(c.done);
    await db
      .insert(days)
      .values({ habitId, day: c.day, completed })
      .onDuplicateKeyUpdate({ set: { completed } });
    await db
      .insert(history)
      .values({ habitId, day: c.day, operation: c.done ? "complete" : "undo" });
    return;
  }
  if (h.last) return "INVALID";
  if (c.kind === "remove") {
    await db
      .update(habits)
      .set({ last: today, deletedAt: sql`UTC_TIMESTAMP(6)` })
      .where(eq(habits.id, habitId));
  } else {
    const current = versionAt(h, today);
    const planned = h.versions.at(-1)!;
    if (planned.name === c.name && planned.mask === c.mask) return;
    // Keep today's commitments. Later edits for the same effective date win by ID.
    if (today >= h.start && current.name !== c.name)
      await db
        .insert(versions)
        .values({ habitId, from: today, name: c.name, mask: current.mask });
    if (today < h.start || planned.from > today || c.mask !== current.mask)
      await db.insert(versions).values({
        habitId,
        from: today < h.start ? h.start : shift(today, 1),
        name: c.name,
        mask: c.mask,
      });
  }
  await db.insert(history).values({ habitId, day: today, operation: c.kind });
}

async function revision(db: MySql2Database) {
  const [latest] = await db
    .select({ id: history.id })
    .from(history)
    .orderBy(desc(history.id))
    .limit(1);
  return latest?.id;
}

function original(h: Habit | undefined, today: string) {
  if (!h) return [];
  const first = h.start > today ? h.start : today;
  const dates = first > today ? [first] : [first, shift(first, 1)];
  return dates.map((from) => {
    const { name, mask } = versionAt(h, from);
    return { from, name, mask };
  });
}
async function reverseHabit(
  tx: MySql2Database,
  list: Habit[],
  year: number,
  today: string,
  op: HabitInverse,
  redo: boolean,
) {
  const { change: c, id: habitId } = op;
  if (c.kind === "mark")
    return apply(tx, list, year, today, {
      ...c,
      done: redo ? c.done : !c.done,
    });
  if (c.kind === "edit") {
    if (redo) return apply(tx, list, year, today, c);
    for (const v of op.previous)
      await tx.insert(versions).values({ habitId, ...v });
    await tx.insert(history).values({ habitId, day: today, operation: "edit" });
    return;
  }
  // A different device may have linked the new habit to a goal without
  // changing habit_history. Both writers hold the same owner row lock.
  if (c.kind === "create" && !redo) {
    const [linked] =
      await tx.execute(sql`SELECT 1 FROM annual_entries e JOIN annual_changes c ON c.id=e.change_id
      WHERE e.entry_type='routine' AND e.removed=0 AND JSON_UNQUOTE(JSON_EXTRACT(e.details,'$.habit'))=${String(habitId)}
      AND NOT EXISTS (SELECT 1 FROM annual_entries n JOIN annual_changes nc ON nc.id=n.change_id
        WHERE n.entity_key=e.entity_key AND nc.year_number=c.year_number AND n.change_id>e.change_id)
      LIMIT 1`);
    if (Array.isArray(linked) && linked.length) return "STALE" as const;
  }
  const hide = c.kind === "create" ? !redo : redo;
  const cutoff =
    c.kind === "create"
      ? shift(today < firstDay ? firstDay : today, -1)
      : today;
  await tx
    .update(habits)
    .set({
      last: hide ? cutoff : null,
      deletedAt: hide ? sql`UTC_TIMESTAMP(6)` : null,
    })
    .where(eq(habits.id, habitId));
  await tx
    .insert(history)
    .values({ habitId, day: today, operation: hide ? "remove" : "undo" });
}
export function discipline(
  database: ReturnType<typeof createDatabase>,
  key: string,
  input: DisciplineRequest,
  clock = () => new Date(),
) {
  return database.withSession((db) =>
    db.transaction(async (tx) => {
      // Same lock order as settings. Take both locks before starting a consistent read.
      const [session] = await tx
        .select()
        .from(sessions)
        .where(
          and(eq(sessions.tokenHash, key), gt(sessions.expiresMs, Date.now())),
        )
        .for("update");
      if (!session) return "AUTH_REQUIRED" as const;
      const [owner] = await tx
        .select()
        .from(settings)
        .where(eq(settings.id, 1))
        .for("update");
      const { year } = input;
      if (!owner || (owner.activeYear !== year && !("reverse" in input)))
        return "STALE_SETTINGS" as const;
      const now = clock();
      const today = localDay(now);
      const previous = await revision(tx);
      let list = await loadHabits(tx, year);
      let ticket;
      if ("reverse" in input) {
        const { inverse, signature } = input.reverse;
        if (
          input.revision !== previous ||
          input.today !== today ||
          !issued(key, "habits", [year, today, inverse], signature)
        )
          return "STALE" as const;
        const failure = await reverseHabit(
          tx,
          list,
          year,
          today,
          inverse,
          input.redo,
        );
        if (failure) return failure;
        list = await loadHabits(tx, year);
      } else if ("change" in input) {
        if (input.revision !== previous || input.today !== today)
          return "STALE" as const;
        const change = input.change;
        const h =
          change.kind === "create"
            ? undefined
            : list.find((v) => v.id === change.id);
        const failure = await apply(tx, list, year, today, change);
        if (failure) return failure;
        list = await loadHabits(tx, year);
        const inverse = {
          id: h?.id ?? list.at(-1)!.id,
          change,
          previous: change.kind === "edit" ? original(h, today) : [],
        };
        ticket = {
          inverse,
          signature: receipt(key, "habits", [year, today, inverse]),
        };
      } else if (!previous && !list.length) {
        for (const name of initial) await add(tx, today, name, everyDay);
        list = await loadHabits(tx, year);
      }
      if (!list.length) throw new Error("Missing habits");
      return snapshot.parse({
        ...(ticket ? { receipt: ticket } : {}),
        year,
        today,
        untilTomorrowMs: untilTomorrow(now),
        habits: list,
        revision: await revision(tx),
      });
    }),
  );
}
