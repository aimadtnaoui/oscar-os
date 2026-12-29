import { expect, it } from "vitest";
import {
  migrateAtStartup,
  readMigrations,
  schemaReadiness,
} from "../server/src/database/migrations";
import { engines, isolatedDatabase } from "./isolated";

it("12.3.4 upgrades an existing 0015 workspace and preserves preferences on restart", async () => {
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  const { db } = isolated;
  try {
    const plan = (await readMigrations("database/migrations")).slice(0, 16);
    expect(await migrateAtStartup(db, plan.slice(0, 15))).toBe(15);
    const sql = (q: string) =>
      db.withSession(async (_, c) => (await c.query(q))[0]);
    await sql("INSERT INTO workspace_years(year_number) VALUES (2027)");
    await sql(
      "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2027,'Africa/Casablanca','MAD',12)",
    );
    expect(await migrateAtStartup(db, plan)).toBe(1);
    expect(await schemaReadiness(db, plan)()).toBe(true);
    expect(
      await sql("SELECT active_year,hour_cycle FROM owner_settings"),
    ).toEqual([{ active_year: 2027, hour_cycle: 12 }]);
    expect(await sql("SELECT id FROM evolution_preferences")).toEqual([]);
    await db.withSession(async (_, c) => {
      await c.execute(
        "INSERT INTO evolution_preferences(id,layout) VALUES (1,?)",
        [
          JSON.stringify({
            axes: [],
            metrics: [],
            hiddenAxes: [],
            hidden: [],
            period: "week",
          }),
        ],
      );
    });
    expect(await migrateAtStartup(db, plan)).toBe(0);
    expect(
      await sql(
        "SELECT revision,JSON_UNQUOTE(JSON_EXTRACT(layout,'$.period')) AS chosen FROM evolution_preferences",
      ),
    ).toEqual([{ revision: 1, chosen: "week" }]);
  } finally {
    await isolated.close();
  }
}, 180000);
