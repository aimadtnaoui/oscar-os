import { randomUUID, randomBytes } from "node:crypto";
import { it, expect } from "vitest";
import { engines, isolatedDatabase } from "./isolated";
import { monthly } from "../server/src/monthly/store";
import { monthlyInput, type MonthlyChange } from "../shared/monthly";
import { milestones } from "../server/src/monthly/awards";
import { search } from "../server/src/search/registry";
import { moroccanTime } from "./notification-time";
import { candidates } from "../server/src/notifications/schedule";
import { defaults } from "../shared/notifications";

it("serializes award claims, preserves payments, signs January defaults and cancels completed reminders", async () => {
  const isolated = await isolatedDatabase(engines.at(-1)!.image);
  const db = isolated.db,
    keys = [
      randomBytes(32).toString("hex"),
      randomBytes(32).toString("hex"),
    ] as const;
  try {
    await isolated.bootstrap();
    const now = moroccanTime("2027-01-16T15:00");
    const access = { database: db, hash: "test", origin: "", clock: () => now };
    await db.withSession(async (_, c) => {
      await c.execute("INSERT INTO workspace_years(year_number) VALUES(2027)");
      await c.execute(
        "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2027,'Africa/Casablanca','MAD',24)",
      );
      for (const key of keys)
        await c.execute(
          "INSERT INTO owner_sessions(token_hash,expires_ms) VALUES(?,?)",
          [key, Date.now() + 600000],
        );
      const goal = randomUUID();
      const insert = async (
        kind: string,
        details: object,
        amount: number | null,
      ) => {
        await c.execute(
          "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(2027,?,?)",
          [randomUUID(), "a".repeat(64)],
        );
        await c.execute(
          "INSERT INTO annual_entries(change_id,entity_key,entry_type,goal_key,event_day,amount_centimes,details,removed) VALUES(LAST_INSERT_ID(),?,?,?,'2027-01-10',?,?,0)",
          [
            kind === "goal" ? goal : randomUUID(),
            kind,
            kind === "cost" || kind === "task" ? goal : null,
            amount,
            JSON.stringify(details),
          ],
        );
      };
      await insert(
        "goal",
        { mode: "event", name: "الخطوبة", area: "life" },
        null,
      );
      await insert("task", { name: "تحضيرات الخطوبة" }, null);
      await insert("earned", { name: "دخل" }, 15500000);
      await insert("cost", { name: "مصروف" }, 1000000);
      expect(await search(c, { query: "الخطوبة" })).toEqual([]);
      expect(
        await search(c, { query: "مصروف", section: "finance" }),
      ).toHaveLength(1);
    });
    expect(await milestones(access, "invalid", true)).toBeNull();
    const claims = await Promise.all(
      keys.map((k) => milestones(access, k, true)),
    );
    expect(claims.flat()).toHaveLength(2);
    expect(claims.some((c) => c?.length === 0)).toBe(true);
    expect(await milestones(access, keys[0], true)).toEqual([]);
    expect(await milestones(access, keys[1], false)).toMatchObject([
      { awards: [{ level: 100000 }, { level: 150000 }] },
    ]);
    const month = "2027-01";
    const run = async (revision = 0, change?: MonthlyChange) => {
      const out = await monthly(
        access,
        keys[0],
        monthlyInput.parse(
          change
            ? { month, revision, request: randomUUID(), change }
            : { month },
        ),
      );
      if (typeof out === "string") throw Error(out);
      return out;
    };
    const first = await run();
    expect(first.links).toEqual([]);
    expect(first.series["core-net"]!.value).toEqual("14500000");
    expect(first.core.length + first.plan.goals.length).toBe(7);
    expect(
      monthlyInput.safeParse({
        month,
        revision: 0,
        request: randomUUID(),
        change: { action: "delete", id: first.core[0]!.id },
      }).success,
    ).toBe(false);
    const check = first.plan.goals.find((g) => g.source === "check")!;
    const removed = await run(0, { action: "delete", id: check.id });
    expect((await run()).plan.goals).toHaveLength(3);
    const restored = await run(1, {
      action: "replay",
      before: first.plan,
      after: removed.plan,
      redo: false,
      signature: removed.signature!,
    });
    expect(restored.plan).toEqual(first.plan);
    const goal = { ...check, reminder: "2027-01-16T15:00" };
    await run(2, {
      action: "save",
      goal: {
        id: goal.id,
        annual: null,
        source: "check",
        title: goal.title,
        unit: goal.unit,
        target: goal.target,
        reminder: goal.reminder,
      },
    });
    const due = async () =>
      (
        await db.withSession((tx, c) => candidates(tx, c, now, defaults))
      ).filter((n) => n.category === "goal");
    expect(await due()).toHaveLength(1);
    await run(3, {
      action: "log",
      id: goal.id,
      item: { id: randomUUID(), day: "2027-01-16", value: "100", note: "" },
    });
    expect(await due()).toEqual([]);
  } finally {
    await isolated.close();
  }
}, 90000);
