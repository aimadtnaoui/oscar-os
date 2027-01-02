import { setTimeout as wait } from "node:timers/promises";
import { receipt, issued } from "../history.js";
import type { OwnerAccess } from "../owner/routes.js";
import {
  type Command,
  type Configuration,
  type Inbox,
  type Reminder,
} from "../../../shared/notifications.js";
import { config, rows, write, deactivate, type Connection } from "./db.js";
import { shift } from "../../../shared/discipline.js";
import { release, stamp } from "./clock.js";
import {
  hash,
  seal,
  send,
  validSubscription,
  vapid,
  type Keys,
} from "./push.js";
import { timingSafeEqual } from "node:crypto";

export function authorized(
  value: string | undefined,
  secret = process.env.NOTIFICATIONS_CRON_SECRET,
) {
  return (
    !!secret &&
    /^[A-Za-z0-9_-]{43,128}$/.test(secret) &&
    !!value &&
    timingSafeEqual(Buffer.from(hash(value)), Buffer.from(hash(secret)))
  );
}

async function count(c: Connection) {
  const [r] = await rows(
    c,
    "SELECT COUNT(*) AS total FROM notification_inbox WHERE removed=0 AND seen=0",
  );
  return Number(r!.total);
}
async function settings(
  c: Connection,
  now: string,
  current: string,
  keys?: Keys,
  selected?: string,
): Promise<Configuration> {
  const prefs = await config(c);
  const devices = await rows(
    c,
    "SELECT device_id,label,registered_ms FROM push_devices WHERE sealed IS NOT NULL ORDER BY registered_ms DESC",
  );
  const items = await rows(
    c,
    "SELECT reminder_id,revision,title,note,local_at FROM personal_reminders WHERE active=1 AND (local_at>=? OR reminder_id=?) ORDER BY local_at",
    [shift(now.slice(0, 10), -1), selected ?? ""],
  );
  return {
    ...prefs,
    now,
    publicKey: keys?.publicKey ?? null,
    devices: devices.map((r) => ({
      id: r.device_id,
      label: r.label,
      registered: Number(r.registered_ms),
      current: r.device_id === current,
    })),
    reminders: items
      .filter(
        (r) =>
          r.reminder_id === selected ||
          r.local_at >= now.slice(0, 10) ||
          release(r.local_at, prefs.preferences.quiet) >= now,
      )
      .map((r): Reminder => ({
        key: r.reminder_id,
        revision: r.revision,
        at: r.local_at,
        title: r.title,
        note: r.note,
      })),
  };
}

export async function act(
  access: OwnerAccess,
  session: string,
  current: string,
  cmd: Command,
) {
  const now = access.clock?.() ?? new Date(),
    local = stamp(now),
    ms = now.getTime();
  const keys = vapid();
  const action = cmd.action;
  const reading =
    action === "list" || action === "settings" || action === "count";
  const result = await access.database.withSession((db, c) =>
    db.transaction(async () => {
      const [valid] = await rows(
        c,
        "SELECT 1 FROM owner_sessions WHERE token_hash=? AND expires_ms>?" +
          (reading ? "" : " FOR UPDATE"),
        [session, Date.now()],
      );
      if (!valid) return 401;
      if (!reading)
        await rows(c, "SELECT id FROM owner_settings WHERE id=1 FOR UPDATE");
      switch (cmd.action) {
        case "count":
          return { unread: await count(c) };
        case "list": {
          const notices = await rows(
            c,
            "SELECT id,category,detail,created_ms,seen FROM notification_inbox WHERE removed=0 AND id<? ORDER BY id DESC LIMIT 31",
            [cmd.before ?? 4294967296],
          );
          return {
            unread: await count(c),
            more: notices.length > 30,
            items: notices.slice(0, 30).map((n) => ({
              id: n.id,
              category: n.category,
              detail: n.detail,
              created: Number(n.created_ms),
              seen: !!n.seen,
            })),
          } satisfies Inbox;
        }
        case "readAll":
        case "read":
        case "remove": {
          const field = cmd.action === "remove" ? "removed" : "seen";
          const all = cmd.action === "readAll";
          const affected = await rows(
            c,
            `SELECT id FROM notification_inbox WHERE removed=0 AND ${field}=0 AND id${all ? "<=" : "="}? ORDER BY id FOR UPDATE`,
            [all ? cmd.through : cmd.id],
          );
          if (!affected.length) return { ok: true };
          const ids: number[] = affected.map((r) => r.id);
          await write(
            c,
            `UPDATE notification_inbox SET ${field}=1 WHERE id IN (${ids.map(() => "?")})`,
            ids,
          );
          return {
            ok: true,
            edit: {
              field,
              ids,
              signature: receipt(session, "inbox", [field, ids]),
            },
          };
        }
        case "replayInbox": {
          const { field, ids, signature } = cmd.edit;
          if (!issued(session, "inbox", [field, ids], signature)) return 409;
          const col = field === "removed" ? "removed" : "seen";
          const where = `id IN (${ids.map(() => "?")}) AND ${col}=?${col === "seen" ? " AND removed=0" : ""}`;
          const params = [...ids, Number(!cmd.redo)];
          if (
            (
              await rows(
                c,
                "SELECT id FROM notification_inbox WHERE " +
                  where +
                  " FOR UPDATE",
                params,
              )
            ).length !== ids.length
          )
            return 409;
          await write(
            c,
            `UPDATE notification_inbox SET ${col}=? WHERE ${where}`,
            [Number(cmd.redo), ...params],
          );
          break;
        }
        case "reactivate": {
          const updated = await write(
            c,
            "UPDATE personal_reminders SET active=1,revision=revision+1 WHERE reminder_id=? AND revision=? AND active=0 AND local_at>?",
            [cmd.key, cmd.revision, local],
          );
          if (!updated.affectedRows) return 409;
          break;
        }
        case "settings":
          return settings(c, local, current, keys, cmd.selected);
        case "save": {
          const old = await config(c);
          if (cmd.revision !== old.revision) return 409;
          await write(
            c,
            old.revision
              ? "UPDATE notification_settings SET preferences=?,revision=revision+1 WHERE id=1"
              : "INSERT INTO notification_settings (id,preferences) VALUES(1,?)",
            [JSON.stringify(cmd.preferences)],
          );
          break;
        }
        case "remind": {
          const r = cmd.reminder;
          if (r.at <= local) return 422;
          const [old] = await rows(
            c,
            "SELECT revision FROM personal_reminders WHERE reminder_id=?",
            [r.key],
          );
          if (!r.revision) {
            if (old) return 409;
            await write(
              c,
              "INSERT INTO personal_reminders(reminder_id,title,note,local_at,active) VALUES(?,?,?,?,1)",
              [r.key, r.title, r.note, r.at],
            );
          } else if (
            !(
              await write(
                c,
                "UPDATE personal_reminders SET title=?,note=?,local_at=?,revision=revision+1 WHERE reminder_id=? AND active=1 AND revision=?",
                [r.title, r.note, r.at, r.key, r.revision],
              )
            ).affectedRows
          )
            return 409;
          break;
        }
        case "cancel":
          if (
            !(
              await write(
                c,
                "UPDATE personal_reminders SET active=0,revision=revision+1 WHERE reminder_id=? AND revision=? AND active=1",
                [cmd.key, cmd.revision],
              )
            ).affectedRows
          )
            return 409;
          break;
        case "subscribe": {
          if (!keys) return 503;
          if (!validSubscription(cmd.subscription)) return 400;
          const id = hash(cmd.subscription.endpoint);
          if (current && current !== id) await deactivate(c, current);
          const data = seal(cmd.subscription, keys);
          const [device] = await rows(
            c,
            "SELECT 1 FROM push_devices WHERE device_id=?",
            [id],
          );
          await write(
            c,
            device
              ? "UPDATE push_devices SET session_id=?,label=?,sealed=?,registered_ms=? WHERE device_id=?"
              : "INSERT INTO push_devices(session_id,label,sealed,registered_ms,device_id,tested_ms) VALUES(?,?,?,?,?,0)",
            [session, cmd.label, data, ms, id],
          );
          return { registered: id };
        }
        case "revoke":
          await deactivate(c, cmd.device);
          break;
        case "test": {
          if (cmd.device !== current) return 403;
          if (!keys || !(await config(c)).preferences.enabled) return 409;
          const [device] = await rows(
            c,
            "SELECT sealed,tested_ms FROM push_devices WHERE device_id=? AND sealed IS NOT NULL FOR UPDATE",
            [current],
          );
          if (!device) return 409;
          if (Number(device.tested_ms) > ms - 60000) return 429;
          await write(
            c,
            "UPDATE push_devices SET tested_ms=? WHERE device_id=?",
            [ms, current],
          );
          return { test: String(device.sealed) };
        }
      }
      return { ok: true };
    }),
  );
  if (typeof result === "number" || !("test" in result)) return result;
  if (!keys || !result.test) return 503;
  const sealed = result.test;
  if (cmd.action === "test" && cmd.delay === 30) {
    // One user-requested lock-screen test, never the notification scheduler.
    // No open request or DB connection while waiting. A restart drops the test.
    void wait(30000, undefined, { ref: false })
      .then(async () => {
        const active = await access.database.withSession(async (_, c) => {
          if (!(await config(c)).preferences.enabled) return false;
          const [device] = await rows(
            c,
            "SELECT sealed FROM push_devices WHERE device_id=? AND tested_ms=? AND session_id=?",
            [current, ms, session],
          );
          return device?.sealed === sealed;
        });
        if (active) await sendTest(access.database, current, sealed, keys);
      })
      .catch(() => {
        /* A test is never retried or logged with subscription data. */
      });
    return { scheduled: true };
  }
  return sendTest(access.database, current, sealed, keys);
}

async function sendTest(
  database: OwnerAccess["database"],
  current: string,
  sealed: string,
  keys: Keys,
) {
  const sent = await send(current, sealed, keys, true);
  if (sent === "expired")
    await database.withSession(async (_, c) => {
      await write(
        c,
        "UPDATE push_devices SET sealed=NULL WHERE device_id=? AND BINARY sealed=?",
        [current, sealed],
      );
    });
  return sent === "sent" ? { ok: true } : sent === "expired" ? 410 : 503;
}
