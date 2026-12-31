import { decodePlan } from "../monthly/store.js";
import { and, eq, gt } from "drizzle-orm";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  cashKinds,
  type Book,
  type Entry,
} from "../../../shared/annual/model.js";
import { localDay, untilTomorrow } from "../../../shared/discipline.js";
import {
  arrange,
  available,
  layout,
  options,
  type Axis,
  type Frame,
  type EvolutionInput,
} from "../../../shared/evolution.js";
import { firstYear } from "../../../shared/workspace.js";
import { selectEntries, decode } from "../annual/store.js";
import { nextYear } from "../annual/transition.js";
import { loadHabits } from "../discipline/store.js";
import type { OwnerAccess } from "../owner/routes.js";
import { sessions, settings, years } from "../owner/schema.js";
import { calculate } from "./engine.js";
import { range, type Window } from "./periods.js";

async function readBooks(c: PoolConnection, axis: Axis, w: Window) {
  const books: Book[] = [],
    retired = new Set<string>();
  if (axis === "discipline" || !w.buckets.length) return { books, retired };
  const last = Number(w.end.slice(0, 4));
  const from =
    axis === "goals" || axis === "groups"
      ? last
      : Number((w.previous?.start ?? w.start).slice(0, 4));
  const carry = ["finance", "years", "goals", "monthly"].includes(axis);
  const start = carry ? firstYear : from;
  const photos = axis === "body" && w.period === "all";
  const kinds =
    axis === "monthly"
      ? [...cashKinds, "legacy", "goal", "group", "reading"]
      : axis === "finance"
        ? [...cashKinds, "legacy", "goal"]
        : axis === "groups"
          ? ["goal", "group", "reading"]
          : photos
            ? ["goal", "photo", "treatment"]
            : axis === "body"
              ? ["goal", "treatment", "metric", "measure", "routine", "cost"]
              : [];
  const prior =
    axis === "goals" && start < last
      ? [...cashKinds, "legacy", "staff", "wage"]
      : [];
  // One ordered read per axis. Nothing from vault_records, attachments or JPEG blobs.
  const [rows] = await c.execute<RowDataPacket[]>(
    selectEntries +
      " WHERE c.year_number BETWEEN ? AND ?" +
      (kinds.length
        ? " AND e.entry_type IN (" + kinds.map(() => "?").join(",") + ")"
        : "") +
      (prior.length
        ? " AND (c.year_number=? OR e.entry_type IN (" +
          prior.map(() => "?").join(",") +
          "))"
        : "") +
      " ORDER BY c.year_number,c.id,e.entity_key",
    [start, last, ...kinds, ...(prior.length ? [last, ...prior] : [])],
  );
  let cursor = 0,
    entries: Entry[] = [];
  for (let y = start; y <= last; y++) {
    const begin = cursor;
    while (rows[cursor]?.year_number === y) cursor++;
    const state = decode(rows.slice(begin, cursor));
    entries =
      carry && y > firstYear
        ? nextYear(entries, y, state.entries)
        : state.entries;
    if (y < from) continue;
    const effective = entries.filter(
      (e) => e.carriedFrom || !state.removed.has(e.id),
    );
    if (axis === "groups") for (const id of state.removed) retired.add(id);
    books.push({
      year: y,
      entries: effective,
      revision: state.revision,
      today: w.today,
      initialized: state.initialized,
    });
  }
  return { books, retired };
}

export function evolution(
  access: OwnerAccess,
  key: string,
  input: EvolutionInput,
) {
  return access.database.withSession((db, c) =>
    db.transaction(async (tx) => {
      const save = "save" in input;
      const session = tx
        .select({ key: sessions.tokenHash })
        .from(sessions)
        .where(
          and(eq(sessions.tokenHash, key), gt(sessions.expiresMs, Date.now())),
        );
      if (!(await (save ? session.for("update") : session)).length)
        return "auth" as const;
      const owner = tx
        .select({ year: settings.activeYear })
        .from(settings)
        .where(eq(settings.id, 1));
      const [current] = await (save ? owner.for("update") : owner);
      if (!current) return "auth" as const;
      const [rows] = await c.execute<RowDataPacket[]>(
        "SELECT revision,layout FROM evolution_preferences WHERE id=1" +
          (save ? " FOR UPDATE" : ""),
      );
      const row = rows[0],
        revision: number = row?.revision ?? 0;
      if (save) {
        if (revision !== input.revision) return "conflict" as const;
        const json = JSON.stringify(arrange(input.save));
        await c.execute(
          row
            ? "UPDATE evolution_preferences SET layout=?,revision=revision+1 WHERE id=1"
            : "INSERT INTO evolution_preferences(id,layout) VALUES(1,?)",
          [json],
        );
        return { revision: revision + 1 };
      }
      if (input.year !== current.year) return "year" as const;
      const prefs = arrange(
        row
          ? layout.parse(
              typeof row.layout === "string"
                ? JSON.parse(row.layout)
                : row.layout,
            )
          : undefined,
      );
      const axes = available(prefs);
      const axis =
        input.axis && axes.includes(input.axis) ? input.axis : axes[0]!;
      const allowed = options(prefs, axis);
      const requested = input.period ?? prefs.period;
      const period = allowed.includes(requested)
        ? requested
        : allowed.includes("year")
          ? "year"
          : allowed[0]!;
      const now = access.clock?.() ?? new Date(),
        today = localDay(now);
      const list = (await tx.select().from(years).orderBy(years.year)).map(
        (y) => y.year,
      );
      const focus =
        input.focus &&
        input.focus.startsWith(input.year + "-") &&
        input.focus <= today
          ? input.focus
          : undefined;
      const w = range(
        period,
        input.year,
        today,
        list,
        focus,
        axis === "body" || axis === "groups",
      );
      const source = await readBooks(c, axis, w);
      const plans = new Map<string, ReturnType<typeof decodePlan>>();
      if (axis === "monthly" && w.buckets.length) {
        const [rows] = await c.execute<RowDataPacket[]>(
          "SELECT month_key,payload FROM monthly_plans WHERE month_key BETWEEN ? AND ?",
          [(w.previous?.start ?? w.start).slice(0, 7), w.end.slice(0, 7)],
        );
        for (const b of source.books)
          for (let i = 1; i <= 12; i++) {
            const month = b.year + "-" + String(i).padStart(2, "0");
            if (
              month >= (w.previous?.start ?? w.start).slice(0, 7) &&
              month <= w.end.slice(0, 7) &&
              month <= today.slice(0, 7)
            )
              plans.set(month, { goals: [], review: null });
          }
        for (const row of rows)
          plans.set(row.month_key, decodePlan(row.payload));
      }
      const habits =
        w.buckets.length &&
        (axis === "monthly" ||
          axis === "years" ||
          axis === "discipline" ||
          (axis === "body" && period !== "all"))
          ? await loadHabits(
              tx,
              Number((w.previous?.start ?? w.start).slice(0, 4)),
              Number(w.end.slice(0, 4)),
            )
          : [];
      return {
        layout: prefs,
        revision,
        axis,
        period,
        today,
        start: w.start,
        end: w.end,
        previousStart: w.previous?.start ?? null,
        previousEnd: w.previous?.end ?? null,
        refreshMs: untilTomorrow(now),
        ...calculate(axis, { ...source, plans, habits, window: w }),
      } satisfies Frame;
    }),
  );
}
