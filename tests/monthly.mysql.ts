import { randomUUID, randomBytes } from "node:crypto";
import { it, expect } from "vitest";
import { engines, isolatedDatabase } from "./isolated";
import {
  migrateAtStartup,
  readMigrations,
} from "../server/src/database/migrations";
import { monthly } from "../server/src/monthly/store";
import { monthlyInput, type MonthlyChange } from "../shared/monthly";
import { evolution } from "../server/src/evolution/store";
import { search } from "../server/src/search/registry";
import { moroccanTime } from "./notification-time";
import { tick } from "../server/src/notifications/tick";
import { candidates } from "../server/src/notifications/schedule";
import { defaults } from "../shared/notifications";
import { rows } from "../server/src/notifications/db";

it("0023–0025 upgrade once, protects history, corrects monthly sources, compares periods and deduplicates reminders", async () => {
  const isolated = await isolatedDatabase(engines.at(-1)!.image);
  const db = isolated.db,
    key = randomBytes(32).toString("hex");
  try {
    const migrations = (await readMigrations("database/migrations")).slice(
      0,
      25,
    );
    await migrateAtStartup(db, migrations.slice(0, 22));
    await db.withSession(async (_, c) => {
      await c.execute(
        "INSERT INTO workspace_years(year_number) VALUES(2027),(2028)",
      );
      await c.execute(
        "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2028,'Africa/Casablanca','MAD',24)",
      );
      await c.execute(
        "INSERT INTO owner_sessions(token_hash,expires_ms) VALUES(?,?)",
        [key, Date.now() + 600000],
      );
    });
    expect(await migrateAtStartup(db, migrations.slice(0, 23))).toBe(1);
    expect(await migrateAtStartup(db, migrations)).toBe(2);
    expect(await migrateAtStartup(db, migrations)).toBe(0);
    let now = moroccanTime("2027-12-31T21:00");
    const access = { database: db, hash: "test", origin: "", clock: () => now };
    const run = () => tick(access, undefined, async () => "failed");
    const month = "2027-12",
      next = "2028-01";
    const call = async (
      m: string,
      revision = 0,
      change?: MonthlyChange,
      request = randomUUID(),
    ) => {
      const out = await monthly(
        access,
        key,
        monthlyInput.parse(
          change ? { month: m, revision, change, request } : { month: m },
        ),
      );
      if (typeof out === "string") throw Error(out);
      return out;
    };
    const notices = (prefs = defaults) =>
      db.withSession((tx, c) => candidates(tx, c, now, prefs));
    expect(await monthly(access, "invalid", {})).toBe("auth");
    expect(await monthly(access, key, {})).toMatchObject({ month });
    await expect(call("2028-02")).rejects.toThrow();
    expect(await notices()).toContainEqual(
      expect.objectContaining({ category: "review" }),
    );
    const quiet = { ...defaults, quiet: { ...defaults.quiet, start: "20:30" } };
    expect(await notices(quiet)).toEqual([]);
    expect(
      await notices({
        ...defaults,
        review: { ...defaults.review, enabled: false },
      }),
    ).toEqual([]);
    const release = moroccanTime("2028-01-01T10:00");
    const delayed = () =>
      db.withSession((tx, c) => candidates(tx, c, release, quiet));
    expect((await delayed()).map((n) => n.category)).toEqual([
      "review",
      "planning",
    ]);
    await Promise.all([run(), run()]);
    await run();
    const id = randomUUID();
    const goal = {
      id,
      title: "مشي منتظم",
      annual: null,
      source: "manual" as const,
      unit: "كم",
      target: "200",
    };
    const first = await call(month, 0, { action: "save", goal });
    const item = {
      id: randomUUID(),
      value: "200",
      day: "2027-12-01",
      note: "اختبار",
    };
    const log = { action: "log" as const, id, item },
      request = randomUUID();
    const saved = await call(month, 1, log, request);
    expect(saved.completed).toBe(2);
    expect((await call(month, 1, log, request)).revision).toBe(2);
    await expect(call(month, 1, log)).rejects.toThrow("conflict");
    await expect(
      call(next, 0, { action: "copy", id, previous: 2 }),
    ).rejects.toThrow();
    const replay = {
      action: "replay" as const,
      before: first.plan,
      after: saved.plan,
      signature: saved.signature!,
      redo: false,
    };
    await expect(
      call(month, 2, { ...replay, before: { goals: [], review: null } }),
    ).rejects.toThrow();
    expect((await call(month, 2, replay)).completed).toBe(1);
    expect((await call(month, 3, { ...replay, redo: true })).completed).toBe(2);
    const fixed = await call(month, 4, {
      ...log,
      item: { ...item, value: "150" },
    });
    expect(fixed.series[id]).toMatchObject({ value: "150", percent: 75 });
    expect(fixed.plan.goals[0]!.logs).toHaveLength(1);
    const review = {
      complete: true,
      achievements: "",
      reasons: "",
      lessons: "تدرج",
      improvements: "",
    };
    await call(month, 5, { action: "review", review });
    expect((await notices()).some((n) => n.category === "review")).toBe(false);
    const lookup = (query: string) =>
      db.withSession((_, c) =>
        search(c, { section: "monthly", query, year: 2027 }),
      );
    expect(await lookup("تدرج")).toMatchObject([{ id: month + "/review" }]);
    expect(await lookup("مشي")).toMatchObject([{ id: month + "/" + id }]);
    const copy = { action: "copy" as const, id, previous: 6 };
    const planned = await call(next, 0, copy);
    expect(await delayed()).toEqual([]);
    const copied = planned.plan.goals[0]!;
    expect(copied.logs).toEqual([]);
    expect(planned.series[copied.id]!.values).toEqual([]);
    await expect(call(next, 1, copy)).rejects.toThrow();
    await expect(
      call(next, 1, {
        ...log,
        id: copied.id,
        item: { ...item, day: next + "-01" },
      }),
    ).rejects.toThrow();
    expect((await call(month)).series[id]!.value).toBe("150");
    now = moroccanTime("2028-01-01T10:00");
    expect((await notices()).some((n) => n.category === "planning")).toBe(
      false,
    );
    await call(next, 1, { action: "delete", id: copied.id });
    await Promise.all([run(), run()]);
    expect(
      await db.withSession((_, c) =>
        rows(
          c,
          "SELECT category FROM notification_inbox WHERE category IN ('planning','review') ORDER BY category",
        ),
      ),
    ).toEqual([{ category: "planning" }, { category: "review" }]);
    await call(next, 2, { action: "save", goal });
    await call(next, 3, { ...log, item: { ...item, day: next + "-01" } });
    const compare = () =>
      evolution(access, key, { year: 2028, period: "month", axis: "monthly" });
    expect(await compare()).toMatchObject({
      lines: {
        monthlyGoals: [
          { value: "2", previous: "1" },
          { value: "4", previous: "4" },
        ],
      },
    });
    await call(next, 4, { action: "remove", id, log: item.id });
    expect(await compare()).toMatchObject({
      lines: { monthlyGoals: [{ value: "1" }, { value: "4" }] },
    });
    await call(month, 6, { action: "save", goal: { ...goal, title: "جري" } });
    expect(await lookup("مشي")).toEqual([]);
    expect(await lookup("جري")).toHaveLength(1);
    await call(month, 7, { action: "delete", id });
    expect(await lookup("جري")).toEqual([]);
  } finally {
    await isolated.close();
  }
}, 180000);
