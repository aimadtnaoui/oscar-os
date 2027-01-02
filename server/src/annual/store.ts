import { forecasts } from "./forecast.js";
import { issued, receipt } from "../history.js";
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from "mysql2/promise";
import { firstYear } from "../../../shared/workspace.js";
import { localDay, untilTomorrow } from "../../../shared/discipline.js";
import {
  actions,
  entry,
  labelChange,
  pinList,
  defaults,
  labelKey,
  type LabelChange,
  isGoal,
  requireRule as check,
  type Entry,
  type Prior,
  type RequestBody,
} from "../../../shared/annual/model.js";
import { retiredOccasion } from "../../../shared/annual/model.js";
import { checkTeamRemoval, nextYear } from "./transition.js";
import { balance, cashKinds } from "../../../shared/annual/money.js";
import { validate } from "../../../shared/annual/validate.js";
import { sessions, settings } from "../owner/schema.js";
import type { OwnerAccess } from "../owner/routes.js";

type Write = Extract<RequestBody, { request: string }>;
type State = {
  entries: Entry[];
  revision: number;
  pins: string[] | undefined;
  initialized: boolean;
  removed: Set<string>;
  history: Prior[];
};
export const selectEntries = `SELECT c.year_number,c.id,CAST(c.recorded_at AS CHAR) AS stamp,
 e.entity_key,e.entry_type,e.goal_key,CAST(e.event_day AS CHAR) AS day,e.amount_centimes,e.details,e.removed
 FROM annual_changes c JOIN annual_entries e ON c.id=e.change_id`;
export function decode(rows: RowDataPacket[], history?: string): State {
  const current = new Map<string, Entry>();
  const removed = new Set<string>();
  const versions: Prior[] = [];
  let initialized = false;
  let pins: string[] | undefined;
  for (const r of rows) {
    if (r.entry_type === "catalog") continue;
    const details =
      typeof r.details === "string" ? JSON.parse(r.details) : r.details;
    if (r.entry_type === "pins") {
      pins = r.removed ? undefined : pinList.parse(details);
      continue;
    }
    const value = entry.parse({
      ...details,
      id: r.entity_key,
      kind: r.entry_type,
      ...(r.day ? { day: r.day } : {}),
      ...(r.goal_key ? { goal: r.goal_key } : {}),
      ...(r.amount_centimes !== null
        ? { amount: String(r.amount_centimes) }
        : {}),
    });
    if (value.id === history)
      versions.push({ entry: value, removed: !!r.removed, at: r.stamp });
    if (isGoal(value)) initialized = true;
    if (r.removed || retiredOccasion(value, r.year_number))
      removed.add(value.id);
    else removed.delete(value.id);
    // Retiring a goal must never reverse a payment.
    if (r.removed && !isGoal(value)) current.delete(value.id);
    else current.set(value.id, value);
  }
  return {
    entries: [...current.values()],
    pins,
    revision: rows.at(-1)?.id ?? 0,
    initialized,
    removed,
    history: versions,
  };
}
// The owner row lock serializes corrections across years. A previous-year
// correction must invalidate even a form opened in an otherwise empty year.
export async function journal(
  c: PoolConnection,
  year: number,
  writing: boolean,
) {
  // No earlier goals, pins, habits, group readings or allocations are copied.
  const kinds = [...cashKinds, "legacy", "staff", "wage"];
  const [rows] = await c.execute<RowDataPacket[]>(
    selectEntries +
      ` WHERE c.year_number${writing ? ">=" : "="}?
         OR (c.year_number<? AND e.entry_type IN (${kinds.map(() => "?").join(",")}))
        ORDER BY c.id,e.entity_key`,
    [year, year, ...kinds],
  );
  const groups = new Map<number, RowDataPacket[]>();
  for (const row of rows) {
    const group = groups.get(row.year_number) ?? [];
    group.push(row);
    groups.set(row.year_number, group);
  }
  const state = projectYear(groups, year);
  state.revision = rows.findLast((row) => row.year_number <= year)?.id ?? 0;
  return { state, groups };
}
function projectYear(groups: Map<number, RowDataPacket[]>, year: number) {
  const state = decode(groups.get(year) ?? []);
  if (year > firstYear) {
    let entries = decode(groups.get(firstYear) ?? []).entries;
    for (let y = firstYear + 1; y <= year; y++) {
      const local =
        y === year ? state.entries : decode(groups.get(y) ?? []).entries;
      entries = nextYear(entries, y, local);
    }
    state.entries = entries;
  }
  return state;
}
function activeEntries(state: State) {
  return state.entries.filter((e) => e.carriedFrom || !state.removed.has(e.id));
}
// Replay the immutable journal as it was known at Moroccan month close.
// Filtering event days alone would let later corrections rewrite the comparison.
export function entriesAtClose(
  groups: Map<number, RowDataPacket[]>,
  year: number,
  close: string,
) {
  const snapshot = new Map<number, RowDataPacket[]>();
  for (const [y, rows] of groups) {
    if (y > year) continue;
    snapshot.set(
      y,
      rows.filter((row) => {
        const stamp: string = row.stamp;
        const utcDay = stamp.slice(0, 10);
        if (utcDay !== close) return utcDay < close;
        return (
          localDay(new Date(stamp.slice(0, 19).replace(" ", "T") + "Z")) <=
          close
        );
      }),
    );
  }
  return activeEntries(projectYear(snapshot, year));
}
function edits(
  state: State,
  cmd: Exclude<Write, { reverse: number }>,
): Entry[] {
  if ("label" in cmd) return [];
  const { entries, removed } = state;
  const goals = entries.filter(isGoal).filter((e) => !removed.has(e.id));
  if ("pins" in cmd) {
    const valid = new Set(goals.map((g) => g.id));
    check(
      new Set(cmd.pins).size === cmd.pins.length &&
        cmd.pins.every((id) => valid.has(id)),
      "اختر أهدافًا متاحة من السنة الحالية دون تكرار.",
    );
    return [];
  }
  if ("order" in cmd) {
    const ids = new Set(cmd.order);
    check(
      ids.size === cmd.order.length &&
        ids.size === goals.length &&
        goals.every((g) => ids.has(g.id)),
      "ترتيب غير صالح.",
    );
    return goals.map((g) => ({ ...g, rank: cmd.order.indexOf(g.id) }));
  }
  if ("initial" in cmd) {
    check(
      !state.initialized && cmd.initial.every((e) => isGoal(e) && !e.photo),
      "لا يمكن استيراد الأهداف فوق سجلات سابقة.",
    );
    // Import bypasses the regular put checks. An existing UUID must never
    // become a goal or re-use a tombstone in this year's event stream.
    const occupied = new Set(entries.map((e) => e.id));
    check(
      cmd.initial.every((e) => !occupied.has(e.id) && !removed.has(e.id)),
      "يتعارض معرّف هدف مع سجل سابق. لم يتم الاستيراد.",
    );
    return cmd.initial;
  }
  const id = "put" in cmd ? cmd.put.id : cmd.remove;
  const old = entries.find((e) => e.id === id);
  check(!old?.carriedFrom, "السجل منقول تلقائيًا. عدّل الأصل في سنته.");
  check(!removed.has(id), "السجل محذوف.");
  if ("remove" in cmd) {
    check(old, "السجل غير موجود.");
    if (isGoal(old))
      check(!balance(entries).reserved.get(id), "حرّر التخصيص قبل حذف الهدف.");
    return [old];
  }
  const e = cmd.put;
  // This legacy retirement rule also applies on the next read. Do not accept
  // a create/rename only to silently hide the resulting entry.
  check(
    !retiredOccasion(e, cmd.year),
    "هذا العنوان مرتبط بمناسبة مؤرشفة لسنة 2027. اختر عنوانًا مختلفًا.",
  );
  if (e.kind === "opening") {
    check(
      cmd.year === firstYear,
      "يُحسب الرصيد الافتتاحي من السنة السابقة تلقائيًا.",
    );
    check(
      e.amount === "0" || (old && old.amount === e.amount),
      "الرصيد الافتتاحي للسنة الأولى صفر.",
    );
  }
  check(
    !old || (old.kind === e.kind && old.mode === e.mode && old.goal === e.goal),
    "لا يمكن تغيير نوع سجل موجود أو نقله.",
  );
  check(!e.goal || !removed.has(e.goal) || !!old, "الهدف محذوف.");
  check(
    cmd.jpeg ? e.photo === cmd.request : !e.photo || e.photo === old?.photo,
    "مرجع الصورة غير صالح.",
  );
  return [e];
}

// A non-UUID entity key reserves one indexed stream for cross-year preferences.
// Its events share the journal transaction and retry key with the payment.
async function catalog(c: PoolConnection, before = 4294967296) {
  const [rows] = await c.execute<RowDataPacket[]>(
    "SELECT details FROM annual_entries WHERE entity_key='catalog' AND change_id<? ORDER BY change_id",
    [before],
  );
  const index = (names: string[]) =>
    new Map(names.map((n) => [labelKey(n), n]));
  const lists = {
    sources: index(defaults.sources),
    categories: index(defaults.categories),
  };
  for (const row of rows) {
    const { list, name, visible } = labelChange.parse(
      typeof row.details === "string" ? JSON.parse(row.details) : row.details,
    );
    const key = labelKey(name);
    if (visible) lists[list].set(key, name);
    else lists[list].delete(key);
  }
  return {
    sources: [...lists.sources.values()],
    categories: [...lists.categories.values()],
  };
}
function preference(cmd: Write): LabelChange | undefined {
  if ("label" in cmd) return cmd.label;
  if (!("put" in cmd && cmd.remember)) return;
  const { kind, name, category } = cmd.put;
  if ((kind === "earned" || kind === "gift") && name)
    return { list: "sources", name, visible: true };
  check(
    (kind === "cost" || kind === "item") && category,
    "اختر مصدرًا أو تصنيفًا صالحًا.",
  );
  return { list: "categories", name: category, visible: true };
}

// Reconstruct a complete command from immutable journal rows. The inverse of a
// creation is a tombstone; its redo reuses the same entity and photo IDs.
async function restore(
  c: PoolConnection,
  rows: RowDataPacket[],
  cmd: Extract<Write, { reverse: number }>,
) {
  const source = rows.filter((r) => r.id === cmd.reverse);
  check(source.length, "لم يُعثر على العملية الأصلية.");
  const old = decode(rows.filter((r) => r.id < cmd.reverse));
  const saved = decode(source);
  const before = new Map(old.entries.map((e) => [e.id, e]));
  const changes: Entry[] = [];
  let removing = false;
  for (const r of source) {
    if (r.entry_type === "catalog" || r.entry_type === "pins") continue;
    const entry = decode([r], r.entity_key).history[0]!.entry;
    const prior = before.get(entry.id);
    removing = cmd.redo ? !!r.removed : !prior || old.removed.has(entry.id);
    changes.push(cmd.redo ? entry : (prior ?? entry));
  }
  const raw = source.find((r) => r.entry_type === "catalog")?.details;
  let label = raw
    ? labelChange.parse(typeof raw === "string" ? JSON.parse(raw) : raw)
    : undefined;
  if (label && !cmd.redo) {
    const key = labelKey(label.name);
    const name = (await catalog(c, cmd.reverse))[label.list].find(
      (n) => labelKey(n) === key,
    );
    label = { list: label.list, name: name ?? label.name, visible: !!name };
  }
  const pins = source.some((r) => r.entry_type === "pins")
    ? ((cmd.redo ? saved.pins : old.pins) ?? null)
    : undefined;
  return { changes, removing, label, pins };
}

async function write(
  c: PoolConnection,
  { state, groups }: Awaited<ReturnType<typeof journal>>,
  cmd: Write,
  today: string,
  session: string,
) {
  const hash = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
  const [lastRows] = await c.execute<RowDataPacket[]>(
    "SELECT COALESCE(MAX(id),0) rev FROM annual_changes",
  );
  const head = Number(lastRows[0]!.rev);
  const [prior] = await c.execute<RowDataPacket[]>(
    "SELECT id,payload_hash FROM annual_changes WHERE request_key=?",
    [cmd.request],
  );
  if (prior.length) {
    check(prior[0]!.payload_hash === hash, "تعارض مع طلب سابق.");
    // An ordinary retry still returns the latest book without issuing a
    // second history step. Never rebase a retried reversal over another write.
    if (!("reverse" in cmd)) return;
    if (head !== prior[0]!.id) return "stale";
    return { before: cmd.revision, after: head, signature: cmd.signature };
  }
  if (("reverse" in cmd ? head : state.revision) !== cmd.revision)
    return "stale";
  if ("reverse" in cmd)
    check(
      issued(session, "annual", [cmd.year, cmd.reverse], cmd.signature),
      "تعذّر التحقق من العملية.",
    );
  const { changes, removing, label, pins } =
    "reverse" in cmd
      ? await restore(c, groups.get(cmd.year) ?? [], cmd)
      : {
          changes: edits(state, cmd),
          removing: "remove" in cmd,
          label: preference(cmd),
          pins: "pins" in cmd ? cmd.pins : undefined,
        };
  const next = new Map(state.entries.map((e) => [e.id, e]));
  for (const e of changes) {
    if (removing && !isGoal(e)) next.delete(e.id);
    else next.set(e.id, e);
  }
  check(
    new Set(changes.map((e) => e.id)).size === changes.length,
    "معرف مكرر.",
  );
  const put =
    "put" in cmd
      ? cmd.put
      : "reverse" in cmd && !removing && changes.length === 1
        ? changes[0]
        : undefined;
  if (put?.kind === "routine") {
    const [found] = await c.execute<RowDataPacket[]>(
      "SELECT id FROM habits WHERE id=? AND (last_day IS NULL OR (last_day>=starts_on AND last_day>=?)) AND starts_on<=?",
      [put.habit ?? 0, cmd.year + "-01-01", cmd.year + "-12-31"],
    );
    check(found.length, "العادة غير متاحة في هذه السنة.");
  }
  const retired = new Set(state.removed);
  for (const e of changes) {
    if (removing) retired.add(e.id);
    else retired.delete(e.id);
  }
  const values = [...next.values()];
  const after = validate(
    values,
    cmd.year,
    today,
    put,
    state.entries.find((e) => e.id === put?.id),
    { retired, existing: state.entries },
  );
  // Correcting a release can increase the amount held just like a new allocation.
  check(
    after.free >= 0n || after.assigned <= balance(state.entries).assigned,
    "لا يمكن زيادة المبالغ المخصّصة مع رصيد حر سالب.",
  );
  for (const [id, n] of after.reserved)
    check(!n || !retired.has(id), "التصحيح سيعيد تخصيصًا لهدف محذوف.");
  // A correction cannot orphan or overpay a later debt or salary. Check
  // subsequent books under the same lock before writing any journal rows.
  const last = Math.max(cmd.year, ...groups.keys());
  let latest = values;
  for (let y = cmd.year + 1; y <= last; y++) {
    const future = decode(groups.get(y) ?? []);
    latest = nextYear(latest, y, future.entries);
    validate(latest, y, today, undefined, undefined, {
      retired: future.removed,
      existing: future.entries,
    });
  }
  if (removing && changes[0]?.mode === "team")
    checkTeamRemoval(values, changes[0].id, today, latest, last);
  const [result] = await c.execute<ResultSetHeader>(
    "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(?,?,?)",
    [cmd.year, cmd.request, hash],
  );
  if (pins !== undefined)
    await c.execute(
      "INSERT INTO annual_entries(change_id,entity_key,entry_type,details,removed) VALUES(?,'pins','pins',?,?)",
      [result.insertId, JSON.stringify(pins ?? []), Number(pins === null)],
    );
  if (label)
    await c.execute(
      "INSERT INTO annual_entries(change_id,entity_key,entry_type,details,removed) VALUES(?,'catalog','catalog',?,0)",
      [result.insertId, JSON.stringify(label)],
    );
  if ("jpeg" in cmd && cmd.jpeg) {
    const bytes = Buffer.from(cmd.jpeg, "base64");
    check(
      put &&
        [
          "goal",
          "group",
          "photo",
          "item",
          "want",
          "owned",
          "treatment",
        ].includes(put.kind) &&
        bytes.length >= 32 &&
        bytes.readUInt16BE(0) === 0xffd8 &&
        bytes.readUInt16BE(bytes.length - 2) === 0xffd9,
      "صورة غير صالحة.",
    );
    await c.execute("INSERT INTO annual_photos(change_id,jpeg) VALUES(?,?)", [
      result.insertId,
      bytes,
    ]);
  }
  for (const { id, kind, goal, day, amount, ...details } of changes) {
    await c.execute(
      `INSERT INTO annual_entries(change_id,entity_key,entry_type,goal_key,event_day,amount_centimes,details,removed)
   VALUES(?,?,?,?,?,?,?,?)`,
      [
        result.insertId,
        id,
        kind,
        goal ?? null,
        day ?? null,
        amount ?? null,
        JSON.stringify(details),
        Number(removing),
      ],
    );
  }
  if (!("initial" in cmd))
    return {
      before: head,
      after: result.insertId,
      signature: receipt(session, "annual", [cmd.year, result.insertId]),
    };
}

export function annual(access: OwnerAccess, key: string, input: RequestBody) {
  return access.database.withSession((db, c) =>
    db.transaction(async (tx) => {
      const [session] = await tx
        .select()
        .from(sessions)
        .where(
          and(eq(sessions.tokenHash, key), gt(sessions.expiresMs, Date.now())),
        )
        .for("update");
      if (!session) return "auth";
      const [owner] = await tx
        .select()
        .from(settings)
        .where(eq(settings.id, 1))
        .for("update");
      if (!owner || (owner.activeYear !== input.year && !("reverse" in input)))
        return "year";
      const { year } = input;
      const now = access.clock?.() ?? new Date();
      const today = localDay(now);
      if ("previous" in input) {
        const [years] = await c.execute<RowDataPacket[]>(
          "SELECT DISTINCT year_number FROM annual_changes WHERE year_number<? ORDER BY year_number DESC",
          [year],
        );
        // Keep years with no equipment visible, but don't fetch every financial
        // entry again or issue one statement per year to render the archive.
        const types = ["goal", ...actions.setup];
        const [records] = await c.execute<RowDataPacket[]>(
          selectEntries +
            " WHERE c.year_number<? AND e.entry_type IN (" +
            types.map(() => "?").join(",") +
            ") ORDER BY c.year_number DESC,c.id,e.entity_key",
          [year, ...types],
        );
        const list = [];
        let cursor = 0;
        for (const row of years) {
          const start = cursor;
          while (records[cursor]?.year_number === row.year_number) cursor++;
          const past = decode(records.slice(start, cursor));
          const setups = new Set(
            past.entries.filter((e) => e.mode === "setup").map((e) => e.id),
          );
          list.push({
            year: row.year_number,
            items: past.entries.filter((e) => e.goal && setups.has(e.goal)),
          });
        }
        return list;
      }
      if ("history" in input) {
        const [records] = await c.execute<RowDataPacket[]>(
          selectEntries +
            " WHERE c.year_number=? AND e.entity_key=? ORDER BY c.id",
          [year, input.history],
        );
        return decode(records, input.history).history;
      }
      let books = await journal(c, year, "request" in input);
      let change;
      if ("request" in input) {
        const result = await write(c, books, input, today, key);
        if (result === "stale") return "stale";
        change = result;

        books = await journal(c, year, false);
      }
      const { state } = books;
      const entries = activeEntries(state);
      return {
        year,
        today,
        ...(change ? { receipt: change } : {}),
        pins: state.pins?.filter((id) => !state.removed.has(id)),
        catalog: await catalog(c),
        refreshMs: untilTomorrow(now),
        entries,
        forecasts: forecasts(year, today, entries, (close) =>
          entriesAtClose(books.groups, year, close),
        ),
        initialized: state.initialized,
        revision: state.revision,
      };
    }),
  );
}

export function privatePhoto(access: OwnerAccess, key: string, photo: string) {
  return access.database.withSession(async (_, c) => {
    const [rows] = await c.execute<RowDataPacket[]>(
      `SELECT p.jpeg FROM annual_photos p JOIN annual_changes a ON p.change_id=a.id
    WHERE a.request_key=? AND EXISTS(SELECT 1 FROM owner_sessions WHERE token_hash=? AND expires_ms>?)`,
      [photo, key, Date.now()],
    );
    return rows[0]?.jpeg as Buffer | undefined;
  });
}
