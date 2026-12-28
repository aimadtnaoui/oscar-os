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
import { balance } from "../../../shared/annual/money.js";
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
async function read(
  c: PoolConnection,
  year: number,
  history?: string,
): Promise<State> {
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT c.id,CAST(c.recorded_at AS CHAR) AS stamp,
 e.entity_key,e.entry_type,e.goal_key,CAST(e.event_day AS CHAR) AS day,e.amount_centimes,e.details,e.removed
 FROM annual_changes c JOIN annual_entries e ON c.id=e.change_id
 WHERE c.year_number=? ORDER BY c.id,e.entity_key`,
    [year],
  );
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
      pins = pinList.parse(details);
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
    if (r.removed) removed.add(value.id);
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
function edits(state: State, cmd: Write): Entry[] {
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
  check(!removed.has(id), "السجل محذوف.");
  if ("remove" in cmd) {
    check(old, "السجل غير موجود.");
    if (isGoal(old))
      check(!balance(entries).reserved.get(id), "حرّر التخصيص قبل حذف الهدف.");
    return [old];
  }
  const e = cmd.put;
  if (cmd.year === firstYear && e.kind === "opening")
    check(
      e.amount === "0" || (old && old.amount === e.amount),
      "الرصيد الافتتاحي للسنة الأولى صفر.",
    );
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
async function catalog(c: PoolConnection) {
  const [rows] = await c.execute<RowDataPacket[]>(
    "SELECT details FROM annual_entries WHERE entity_key='catalog' ORDER BY change_id",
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

async function write(
  c: PoolConnection,
  state: State,
  cmd: Write,
  today: string,
) {
  const hash = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
  const [prior] = await c.execute<RowDataPacket[]>(
    "SELECT payload_hash FROM annual_changes WHERE request_key=?",
    [cmd.request],
  );
  if (prior.length) {
    check(prior[0]!.payload_hash === hash, "تعارض مع طلب سابق.");
    return;
  }
  if (state.revision !== cmd.revision) return "stale";
  const label = preference(cmd);
  const changes = edits(state, cmd);
  const removing = "remove" in cmd;
  const next = new Map(state.entries.map((e) => [e.id, e]));
  for (const e of changes) {
    if (removing && !isGoal(e)) next.delete(e.id);
    else next.set(e.id, e);
  }
  check(
    new Set(changes.map((e) => e.id)).size === changes.length,
    "معرف مكرر.",
  );
  const put = "put" in cmd ? cmd.put : undefined;
  if (put?.kind === "routine") {
    const [found] = await c.execute<RowDataPacket[]>(
      "SELECT id FROM habits WHERE id=? AND (last_day IS NULL OR last_day>=?) AND starts_on<=?",
      [put.habit ?? 0, cmd.year + "-01-01", cmd.year + "-12-31"],
    );
    check(found.length, "العادة غير متاحة في هذه السنة.");
  }
  const retired = new Set(state.removed);
  if (removing) retired.add(cmd.remove);
  const values = [...next.values()].map((e) =>
    retired.has(e.id) && isGoal(e) ? { ...e, area: "life" as const } : e,
  );
  const after = validate(
    values,
    cmd.year,
    today,
    put,
    state.entries.find((e) => e.id === put?.id),
  );
  // Correcting a release can increase the amount held just like a new allocation.
  check(
    after.free >= 0n || after.assigned <= balance(state.entries).assigned,
    "لا يمكن زيادة المبالغ المخصّصة مع رصيد حر سالب.",
  );
  for (const [id, n] of after.reserved)
    check(!n || !retired.has(id), "التصحيح سيعيد تخصيصًا لهدف محذوف.");
  const [result] = await c.execute<ResultSetHeader>(
    "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(?,?,?)",
    [cmd.year, cmd.request, hash],
  );
  if ("pins" in cmd)
    await c.execute(
      "INSERT INTO annual_entries(change_id,entity_key,entry_type,details,removed) VALUES(?,'pins','pins',?,0)",
      [result.insertId, JSON.stringify(cmd.pins)],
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
      if (owner?.activeYear !== input.year) return "year";
      const { year } = input;
      const now = access.clock?.() ?? new Date();
      const today = localDay(now);
      if ("previous" in input) {
        const [years] = await c.execute<RowDataPacket[]>(
          "SELECT DISTINCT year_number FROM annual_changes WHERE year_number<? ORDER BY year_number DESC",
          [year],
        );
        const list = [];
        for (const row of years) {
          const past = await read(c, row.year_number);
          const setups = past.entries.filter((e) => e.mode === "setup");
          list.push({
            year: row.year_number,
            items: past.entries.filter((e) =>
              setups.some((g) => e.goal === g.id),
            ),
          });
        }
        return list;
      }
      let state = await read(
        c,
        year,
        "history" in input ? input.history : undefined,
      );
      if ("history" in input) return state.history;
      if ("request" in input) {
        if ((await write(c, state, input, today)) === "stale") return "stale";
        state = await read(c, year);
      }
      return {
        year,
        today,
        pins: state.pins?.filter((id) => !state.removed.has(id)),
        catalog: await catalog(c),
        refreshMs: untilTomorrow(now),
        entries: state.entries.filter((e) => !state.removed.has(e.id)),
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
