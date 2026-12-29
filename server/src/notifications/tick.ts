import type { OwnerAccess } from "../owner/routes.js";
import { config, rows, write, type Connection } from "./db.js";
import { send, vapid, type Sender, type Keys } from "./push.js";
import { candidates, type Candidate } from "./schedule.js";
import { windowAt } from "./clock.js";

const lock = "SHA2(CONCAT('oscar:notify:',DATABASE()),256)";
const minute = 60000;
async function record(c: Connection, list: Candidate[], now: number) {
  if (!list.length) return 0;
  const seen = new Set(
    (
      await rows(
        c,
        "SELECT event_key FROM notification_inbox WHERE event_key IN (" +
          list.map(() => "?").join(",") +
          ")",
        list.map((n) => n.key),
      )
    ).map((r) => r.event_key),
  );
  let created = 0;
  for (const n of list) {
    if (seen.has(n.key)) continue;
    const result = await write(
      c,
      "INSERT INTO notification_inbox(event_key,category,detail,created_ms,seen,removed) VALUES(?,?,?,?,0,0)",
      [n.key, n.category, n.detail, now],
    );
    await write(
      c,
      `INSERT INTO push_deliveries(notice_id,device_id,phase,attempts,updated_ms,next_ms)
      SELECT ?,device_id,'pending',0,?,? FROM push_devices WHERE sealed IS NOT NULL`,
      [result.insertId, now, now],
    );
    seen.add(n.key);
    if (++created === 50) break;
  }
  return created;
}

// Persist the claim before contacting a provider. A crash leaves an uncertain
// delivery, never a new job. Only explicit transient failures are retryable.
async function dispatch(
  c: Connection,
  list: Candidate[],
  ms: number,
  keys: Keys,
  sender: Sender,
) {
  const valid = new Set(list.map((n) => n.key));
  const devices = await rows(
    c,
    `SELECT DISTINCT device_id FROM push_deliveries WHERE phase IN ('pending','retry') AND next_ms<=? LIMIT 8`,
    [ms],
  );
  let sent = 0;
  for (const device of devices) {
    const id = String(device.device_id);
    const jobs = await rows(
      c,
      `SELECT d.notice_id,d.attempts,i.event_key,i.seen,i.removed,i.created_ms,p.registered_ms,p.sealed
      FROM push_deliveries d JOIN notification_inbox i ON d.notice_id=i.id JOIN push_devices p ON p.device_id=d.device_id
      WHERE d.device_id=? AND d.phase IN ('pending','retry') AND d.next_ms<=? LIMIT 100`,
      [id, ms],
    );
    const active = jobs.filter(
      (j) =>
        j.sealed &&
        !j.seen &&
        !j.removed &&
        valid.has(j.event_key) &&
        Number(j.registered_ms) <= Number(j.created_ms),
    );
    const skipped = jobs.filter((j) => !active.includes(j));
    if (skipped.length)
      await write(
        c,
        "UPDATE push_deliveries SET phase='cancelled',updated_ms=? WHERE device_id=? AND notice_id IN (" +
          skipped.map(() => "?").join(",") +
          ")",
        [ms, id, ...skipped.map((j) => j.notice_id)],
      );
    if (!active.length) continue;
    const match =
      " WHERE device_id=? AND notice_id IN (" +
      active.map(() => "?").join(",") +
      ")";
    const args = [id, ...active.map((j) => j.notice_id)];
    await write(
      c,
      "UPDATE push_deliveries SET phase='sending',attempts=attempts+1,updated_ms=?" +
        match,
      [ms, ...args],
    );
    // Collapse simultaneous reminders into a single, generic device alert.
    const result = await sender(id, active[0]!.sealed, keys, false);
    if (result === "sent") sent++;
    if (result === "expired")
      await write(
        c,
        "UPDATE push_devices SET sealed=NULL WHERE device_id=? AND registered_ms=?",
        [id, active[0]!.registered_ms],
      );
    await write(
      c,
      `UPDATE push_deliveries SET phase=IF(?='retry' AND attempts>=3,'failed',?),updated_ms=?,
      next_ms=IF(attempts=1,?,?)` + match,
      [result, result, ms, ms + 2 * minute, ms + 5 * minute, ...args],
    );
  }
  return sent;
}
export async function tick(access: OwnerAccess, keys = vapid(), sender = send) {
  return access.database.withSession(async (db, c) => {
    const [row] = await rows(c, "SELECT GET_LOCK(" + lock + ",0) AS acquired");
    if (row?.acquired == null) throw Error();
    if (Number(row.acquired) === 0) return { busy: true };
    if (Number(row?.acquired) !== 1) throw Error();
    try {
      await c.query(
        "SET SESSION innodb_lock_wait_timeout=3, SESSION lock_wait_timeout=3",
      );
      const now = access.clock?.() ?? new Date();
      const ms = now.getTime();
      await write(
        c,
        "UPDATE push_deliveries SET phase='unknown' WHERE phase='sending' AND updated_ms<?",
        [ms - 2 * minute],
      );
      await write(
        c,
        "UPDATE push_deliveries SET phase='cancelled' WHERE phase IN ('pending','retry') AND updated_ms<?",
        [ms - 16 * minute],
      );
      const { list, created, allowed } = await db.transaction(async (tx) => {
        const { preferences } = await config(c);
        const allowed =
          preferences.enabled && !windowAt(now, preferences.quiet).silent;
        const list = allowed ? await candidates(tx, c, now, preferences) : [];
        return { list, created: await record(c, list, ms), allowed };
      });
      const sent =
        allowed && keys ? await dispatch(c, list, ms, keys, sender) : 0;
      return { created, sent };
    } finally {
      const [released] = await rows(
        c,
        "SELECT RELEASE_LOCK(" + lock + ") AS released",
      );
      if (Number(released?.released) !== 1) throw Error();
    }
  });
}
