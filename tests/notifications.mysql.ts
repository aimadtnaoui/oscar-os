import { moroccanTime } from "./notification-time";
import { expect, it, vi } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import {
  migrateAtStartup,
  readMigrations,
  schemaReadiness,
} from "../server/src/database/migrations";
import { engines, isolatedDatabase } from "./isolated";
import { ownerStore } from "../server/src/owner/store";
import { defaults } from "../shared/notifications";
import { candidates } from "../server/src/notifications/schedule";
import { tick } from "../server/src/notifications/tick";
import { act } from "../server/src/notifications/actions";
import { hash, type Sender } from "../server/src/notifications/push";
import { rows, write } from "../server/src/notifications/db";
import { stamp } from "../server/src/notifications/clock";

it("12.3.4 upgrades 0016 and deduplicates deferred notices, overlapping runs and retries across sessions", async () => {
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  const { db } = isolated;
  try {
    const plan = (await readMigrations("database/migrations")).slice(0, 28);
    await migrateAtStartup(db, plan.slice(0, 16));
    const exec = (q: string, args: (string | number)[] = []) =>
      db.withSession((_, c) => write(c, q, args));
    const read = (q: string) => db.withSession((_, c) => rows(c, q));
    await exec("INSERT INTO workspace_years(year_number) VALUES(2027),(2028)");
    await exec(
      "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2027,'Africa/Casablanca','MAD',12)",
    );
    await exec("INSERT INTO habits(starts_on) VALUES ('2027-02-15')");
    await exec(
      "INSERT INTO habit_versions(habit_id,effective_on,name,weekdays) VALUES(1,'2027-02-15','رياضة',127)",
    );
    expect(await migrateAtStartup(db, plan)).toBe(12);
    expect(await schemaReadiness(db, plan)()).toBe(true);
    expect(
      await read("SELECT active_year,hour_cycle FROM owner_settings"),
    ).toEqual([{ active_year: 2027, hour_cycle: 12 }]);
    const scheduled = (when: string) =>
      db.withSession((tx, c) =>
        candidates(tx, c, moroccanTime(when), defaults),
      );
    expect(
      (await scheduled("2027-01-01T10:00")).some(
        (n) => n.category === "planning",
      ),
    ).toBe(false);
    expect(
      (await scheduled("2027-02-01T10:00")).some(
        (n) => n.category === "planning",
      ),
    ).toBe(true);
    const photosOnly = async () =>
      (await scheduled("2027-01-31T20:00")).some(
        (n) => n.category === "moments",
      );
    expect(await photosOnly()).toBe(true);
    const album = (photos: object[]) =>
      exec(
        "INSERT INTO vault_records(record_key, section_name, revision,request_key,payload) VALUES('album-2027-1','album',1,?,?) ON DUPLICATE KEY UPDATE payload=?",
        [randomUUID(), JSON.stringify({ photos }), JSON.stringify({ photos })],
      );
    await album([{ trash: true }]);
    expect(await photosOnly()).toBe(true);
    await album([{ trash: true }, { id: randomUUID() }]);
    expect(await photosOnly()).toBe(false);
    let now = new Date("2027-02-14T21:00Z");
    const access = {
      database: db,
      hash: "test",
      origin: "http://127.0.0.1",
      clock: () => now,
    };
    const session = hash(randomUUID());
    await exec(
      "INSERT INTO owner_sessions(token_hash,expires_ms) VALUES(?,?)",
      [session, Date.now() + 180000],
    );
    const keys = { ...generateVAPIDKeys(), subject: "https://example.org" };
    vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
    vi.stubEnv("VAPID_SUBJECT", keys.subject);
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
      keys: {
        auth: randomBytes(16).toString("base64url"),
        p256dh: generateVAPIDKeys().publicKey,
      },
    };
    const device = hash(subscription.endpoint);
    const enroll = () =>
      act(access, session, "", {
        action: "subscribe",
        subscription,
        label: "حاسوب",
      });
    expect(await enroll()).toEqual({ registered: device });
    expect(await act(access, session, "", { action: "test", device })).toBe(
      403,
    );
    expect(
      JSON.stringify(
        await act(access, session, device, { action: "settings" }),
      ),
    ).not.toContain(subscription.endpoint);
    const reminder = {
      key: randomUUID(),
      revision: 0,
      at: "2027-02-14T23:55",
      title: "تذكير",
      note: "",
    };
    expect(
      await act(access, session, device, { action: "remind", reminder }),
    ).toEqual({ ok: true });
    expect(
      await act(access, session, device, { action: "remind", reminder }),
    ).toBe(409);
    now = new Date("2027-02-15T09:59Z");
    expect(
      await act(access, session, device, { action: "settings" }),
    ).toMatchObject({ reminders: [{ key: reminder.key }] });
    let sends = 0;
    const send: Sender = async () => {
      sends++;
      return sends === 1 ? "retry" : sends === 2 ? "sent" : "expired";
    };
    const run = () => tick(access, keys, send);
    now = new Date("2027-02-14T23:55Z");
    expect(await run()).toEqual({ created: 0, sent: 0 });
    now = new Date("2027-02-15T10:00Z");
    await Promise.all([run(), run()]);
    expect(sends).toBe(1);
    expect(
      await read("SELECT category FROM notification_inbox ORDER BY category"),
    ).toEqual([{ category: "habits" }, { category: "personal" }]);
    await exec(
      "INSERT INTO habit_days(habit_id,local_day,completed) VALUES(1,'2027-02-15',1)",
    );
    expect(await migrateAtStartup(db, plan)).toBe(0);
    now = new Date("2027-02-15T10:02Z");
    expect(await run()).toEqual({ created: 0, sent: 1 });
    await run();
    expect(sends).toBe(2);
    expect(
      await read(
        "SELECT phase,attempts FROM push_deliveries ORDER BY attempts",
      ),
    ).toEqual([
      { phase: "cancelled", attempts: 1 },
      { phase: "sent", attempts: 2 },
    ]);
    now = new Date("2027-02-16T10:00Z");
    await run();
    expect(await read("SELECT sealed FROM push_devices")).toEqual([
      { sealed: null },
    ]);
    await enroll();
    const retry = () => tick(access, keys, async () => "retry");
    for (const t of ["00", "02", "07", "13"]) {
      now = new Date("2027-02-17T10:" + t + "Z");
      await retry();
    }
    expect(
      await read("SELECT attempts FROM push_deliveries WHERE phase='failed'"),
    ).toEqual([{ attempts: 3 }]);
    await ownerStore(db).revoke(session);
    expect(await read("SELECT sealed FROM push_devices")).toEqual([
      { sealed: null },
    ]);
    expect(await act(access, session, device, { action: "list" })).toBe(401);
    await exec(
      "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES('story-2027-11','moments',1,?,?)",
      [randomUUID(), JSON.stringify({ story: "تم التوثيق" })],
    );
    await exec(
      "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(2027,?,?)",
      [randomUUID(), hash("test")],
    );
    await exec(
      "INSERT INTO annual_entries(change_id,entity_key,entry_type,event_day,amount_centimes,details,removed) VALUES(1,?,'earned','2027-12-31',1023,?,0)",
      [randomUUID(), JSON.stringify({ name: "مصدر" })],
    );
    for (const d of ["2027-11-30", "2027-12-31", "2028-01-01"]) {
      now = moroccanTime(d + "T20:00");
      expect(stamp(now)).toBe(d + "T20:00");
      await run();
    }
    const notices = await read(
      "SELECT category,detail FROM notification_inbox WHERE category IN ('moments','summary') ORDER BY id",
    );
    expect(notices).toEqual([
      { category: "moments", detail: expect.stringContaining("2027-12") },
      { category: "summary", detail: expect.stringContaining("10 دراهم") },
    ]);
  } finally {
    vi.unstubAllEnvs();
    await isolated.close();
  }
}, 180000);

it("12.3.4 checks unpaid salaries across month and year boundaries without duplicating arrears", async () => {
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  try {
    await isolated.bootstrap();
    await isolated.db.withSession(async (db, c) => {
      await write(c, "INSERT INTO workspace_years(year_number) VALUES(2027)");
      const record = async (kind: string, day: string, details: object) => {
        const id = randomUUID();
        const change = await write(
          c,
          "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(2027,?,?)",
          [randomUUID(), hash(id)],
        );
        await write(
          c,
          "INSERT INTO annual_entries(change_id,entity_key,entry_type,event_day,amount_centimes,details,removed) VALUES(?,?,?,?,10000,?,0)",
          [change.insertId, id, kind, day, JSON.stringify(details)],
        );
        return id;
      };
      const salaries = async (day: string) =>
        (await candidates(db, c, moroccanTime(day + "T15:00"), defaults))
          .filter((n) => n.category === "salary")
          .map((n) => n.detail);
      const ref = await record("staff", "2027-11-01", {
        name: "أ",
        due: 2,
        end: "2027-12-31",
      });
      expect(await salaries("2027-11-29")).toEqual([
        "أ · 2027-12 · 2027-12-02",
      ]);
      await record("advance", "2027-11-29", { ref, month: "2027-12" });
      expect(await salaries("2027-11-29")).toEqual([]);
      expect(await salaries("2027-12-02")).toEqual([]);

      await record("staff", "2027-12-01", { name: "ب", due: 1 });
      const january = ["ب · 2028-01 · 2028-01-01"];
      expect(await salaries("2027-12-29")).toEqual(january);
      expect(await salaries("2027-12-30")).toEqual([]);
      expect(await rows(c, "SELECT year_number FROM workspace_years")).toEqual([
        { year_number: 2027 },
      ]);
      await write(c, "INSERT INTO workspace_years(year_number) VALUES(2028)");
      expect(await salaries("2027-12-29")).toEqual(january);
      expect(await salaries("2028-01-01")).toEqual(january);
    });
  } finally {
    await isolated.close();
  }
}, 180000);
