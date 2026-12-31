import { and, eq, gt } from "drizzle-orm";
import { localDay } from "../../../shared/discipline.js";
import { achievements } from "../../../shared/annual/milestones.js";
import { journal } from "../annual/store.js";
import { loadHabits } from "../discipline/store.js";
import { sessions, settings, years } from "../owner/schema.js";
import type { OwnerAccess } from "../owner/routes.js";
import { rows, write } from "../notifications/db.js";
import { personalRecords } from "./records.js";

export function milestones(access: OwnerAccess, key: string, claim: boolean) {
  return access.database.withSession((db, c) =>
    db.transaction(async (tx) => {
      const auth = tx
        .select({ key: sessions.tokenHash })
        .from(sessions)
        .where(
          and(eq(sessions.tokenHash, key), gt(sessions.expiresMs, Date.now())),
        );
      if (!(await (claim ? auth.for("update") : auth)).length) return null;
      const owner = tx
        .select({ year: settings.activeYear })
        .from(settings)
        .where(eq(settings.id, 1));
      const [current] = await (claim ? owner.for("update") : owner);
      if (!current) return null;
      const today = localDay(access.clock?.() ?? new Date());
      const read = async (y: number) => {
        const { state } = await journal(c, y, false);
        return state.entries.filter(
          (e) => e.carriedFrom || !state.removed.has(e.id),
        );
      };
      if (!claim) {
        const list = await tx
          .select({ year: years.year })
          .from(years)
          .orderBy(years.year);
        const result = [];
        for (const { year } of list) {
          if (year > Number(today.slice(0, 4))) continue;
          result.push(
            personalRecords(
              await read(year),
              await loadHabits(tx, year),
              year,
              today,
            ),
          );
        }
        return result;
      }
      const year = current.year;
      if (year > Number(today.slice(0, 4))) return [];
      const events = achievements(await read(year), today, year);
      if (!events.length) return [];
      const seen = new Set(
        (
          await rows(
            c,
            "SELECT event_key FROM achievement_claims WHERE event_key LIKE ?",
            [year + ":%"],
          )
        ).map((r) => r.event_key),
      );
      const fresh = events.filter((e) => !seen.has(e.key));
      for (const event of fresh)
        await write(
          c,
          "INSERT INTO achievement_claims(event_key,achieved_on) VALUES(?,?)",
          [event.key, event.day],
        );
      return fresh;
    }),
  );
}
