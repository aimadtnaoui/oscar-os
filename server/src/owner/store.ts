import { and, eq, gt, lte, or } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import {
  firstYear,
  workspace,
  type NewYear,
  type Settings,
} from "../../../shared/workspace.js";
import type { createDatabase } from "../database/database.js";
import { attempts, sessions, settings, years } from "./schema.js";

type Database = ReturnType<typeof createDatabase>;
export const lifetime = 24 * 60 * 60 * 1000;
const windowMs = 5 * 60 * 1000;
const owner = 1;

async function snapshot(
  db: MySql2Database,
  expiresMs: number,
  change?: Settings | NewYear,
) {
  const read = db.select().from(settings).where(eq(settings.id, owner));
  const [record] = await (change ? read.for("update") : read);
  if (!record) throw new Error("Owner settings unavailable");
  const { activeYear, timeZone, currency, hourCycle, revision } = record;
  const list = (await db.select().from(years).orderBy(years.year)).map(
    (row) => row.year,
  );
  let current = { activeYear, timeZone, currency, hourCycle, revision };
  if (change) {
    // Serialize year creation and settings changes across tabs and devices.
    if (revision !== change.revision) return "conflict";
    if ("year" in change) {
      if (change.year !== Number(list.at(-1)) + 1) return "invalid";
      await db.insert(years).values({ year: change.year });
      list.push(change.year);
      current.activeYear = change.year;
    } else {
      if (!list.includes(change.activeYear)) return "invalid";
      current = { ...change };
    }
    current.revision++;
    await db.update(settings).set(current).where(eq(settings.id, owner));
  }
  return workspace.parse({
    settings: current,
    years: list,
    remainingMs: expiresMs - Date.now(),
  });
}

export function ownerStore(database: Database) {
  return {
    // One owner, one shared limit across replicas. Never trust a forwarded IP.
    reserveAttempt() {
      return database.withSession((db) =>
        db.transaction(async (tx) => {
          await tx
            .insert(attempts)
            .values({ id: owner, startedMs: Date.now(), attempts: 0 })
            .onDuplicateKeyUpdate({ set: { id: owner } });
          const [row] = await tx
            .select()
            .from(attempts)
            .where(eq(attempts.id, owner))
            .for("update");
          if (!row) throw new Error("Login window unavailable");
          const now = Date.now();
          const left = row.startedMs + windowMs - now;
          if (left > 0 && row.attempts >= 6) return Math.ceil(left / 1000);
          await tx
            .update(attempts)
            .set(
              left <= 0
                ? { startedMs: now, attempts: 1 }
                : { attempts: row.attempts + 1 },
            )
            .where(eq(attempts.id, owner));
          return 0;
        }),
      );
    },

    issue(tokenHash: string, previous: string | undefined) {
      return database.withSession((db) =>
        db.transaction(async (tx) => {
          // Initialize only after a successful password check. Never replace preferences.
          await tx
            .update(attempts)
            .set({ attempts: 0, startedMs: Date.now() })
            .where(eq(attempts.id, owner));
          await tx
            .insert(years)
            .values({ year: firstYear })
            .onDuplicateKeyUpdate({ set: { year: firstYear } });
          await tx
            .insert(settings)
            .values({
              id: owner,
              activeYear: firstYear,
              timeZone: "Africa/Casablanca",
              currency: "MAD",
              hourCycle: 24,
            })
            .onDuplicateKeyUpdate({ set: { id: owner } });
          await tx
            .delete(sessions)
            .where(
              or(
                lte(sessions.expiresMs, Date.now()),
                previous ? eq(sessions.tokenHash, previous) : undefined,
              ),
            );
          const expiresMs = Date.now() + lifetime;
          await tx.insert(sessions).values({ tokenHash, expiresMs });
          return snapshot(tx, expiresMs);
        }),
      );
    },

    workspace(tokenHash: string, change?: Settings | NewYear) {
      return database.withSession((db) =>
        db.transaction(async (tx) => {
          const read = tx
            .select()
            .from(sessions)
            .where(
              and(
                eq(sessions.tokenHash, tokenHash),
                gt(sessions.expiresMs, Date.now()),
              ),
            );
          const [session] = await (change ? read.for("update") : read);
          if (!session) return null;
          return snapshot(tx, session.expiresMs, change);
        }),
      );
    },

    revoke(tokenHash: string, device = "") {
      return database.withSession((db, c) =>
        db.transaction(async (tx) => {
          await tx.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
          await c.execute(
            "UPDATE push_devices SET sealed=NULL WHERE session_id=? OR device_id=?",
            [tokenHash, device],
          );
        }),
      );
    },
  };
}
