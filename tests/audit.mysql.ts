import { randomUUID, randomBytes } from "node:crypto";
import { it, expect } from "vitest";
import { isolatedDatabase, engines } from "./isolated";
import { annual } from "../server/src/annual/store";
import { evolution } from "../server/src/evolution/store";
import { monthly } from "../server/src/monthly/store";
import { bookSchema } from "../shared/annual/model";
import { overview } from "../shared/annual/dashboard";
import { report } from "../shared/annual/reports";

it("reconciles four years of centimes across the book, dashboard, monthly results, evolution and equipment archive", async () => {
  const fixture = await isolatedDatabase(engines.at(-1)!.image);
  try {
    await fixture.bootstrap();
    const key = randomBytes(32).toString("hex");
    const access = {
      database: fixture.db,
      origin: "",
      hash: "test",
      clock: () => new Date("2030-12-31T10:00:00Z"),
    };
    const setup = randomUUID(),
      item = randomUUID();
    await fixture.db.withSession(async (_, c) => {
      await c.query(
        "INSERT INTO workspace_years(year_number) VALUES (2027),(2028),(2029),(2030)",
      );
      await c.query(
        "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2030,'Africa/Casablanca','MAD',24)",
      );
      await c.execute(
        "INSERT INTO owner_sessions(token_hash,expires_ms) VALUES(?,?)",
        [key, Date.now() + 600000],
      );
      let id = 0;
      for (let y = 2027; y <= 2030; y++) {
        const records = [];
        for (let i = 0; i < 1000; i++) {
          const earned = i % 2 === 0;
          records.push([
            ++id,
            randomUUID(),
            earned ? "earned" : "cost",
            null,
            y + "-12-" + String((i % 28) + 1).padStart(2, "0"),
            earned ? 101 : 37,
            JSON.stringify({ name: earned ? "دخل" : "مصروف" }),
            0,
          ]);
        }
        if (y === 2028) {
          records.push([
            ++id,
            setup,
            "goal",
            null,
            null,
            null,
            JSON.stringify({ name: "تجهيزات", area: "work", mode: "setup" }),
            0,
          ]);
          for (const name of ["قديم", "جديد"])
            records.push([
              ++id,
              item,
              "owned",
              setup,
              null,
              null,
              JSON.stringify({ name }),
              0,
            ]);
        }
        await c.query(
          "INSERT INTO annual_changes(id,year_number,request_key,payload_hash) VALUES ?",
          [records.map((r) => [r[0], y, randomUUID(), "a".repeat(64)])],
        );
        await c.query(
          "INSERT INTO annual_entries(change_id,entity_key,entry_type,goal_key,event_day,amount_centimes,details,removed) VALUES ?",
          [records],
        );
      }
    });
    const year = 2030;
    const start = performance.now();
    const book = bookSchema.parse(await annual(access, key, { year }));
    const { totals, earned, spent } = overview(book);
    expect(totals).toMatchObject({
      cash: 128000n,
      free: 128000n,
      earned: 50500n,
      spent: 18500n,
    });
    expect({ earned, spent }).toEqual({ earned: 50500n, spent: 18500n });
    expect(report(totals.ledger, "2030-12", 0n, book.today)).toMatchObject({
      incoming: 50500n,
      outgoing: 18500n,
    });
    const month = await monthly(access, key, { month: "2030-12" });
    expect(month).toMatchObject({
      earned: "50500",
      expenses: "18500",
      series: { "core-net": { value: "32000" } },
    });
    const frame = await evolution(access, key, {
      year,
      axis: "finance",
      period: "month",
    });
    expect(frame).toMatchObject({
      lines: {
        cash: [{ value: "128000" }],
        flows: [{ value: "50500" }, { value: "18500" }],
      },
    });
    const archive = await annual(access, key, { year, previous: true });
    expect(archive).toMatchObject([
      { year: 2029, items: [] },
      { year: 2028, items: [{ id: item, name: "جديد" }] },
      { year: 2027, items: [] },
    ]);
    console.info(
      "4003 revisions, four sequential reads (ms)",
      Math.round(performance.now() - start),
    );
  } finally {
    await fixture.close();
  }
}, 120000);
