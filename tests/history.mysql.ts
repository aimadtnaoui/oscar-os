import { act } from "../server/src/notifications/actions";
import { inboxEdit, type Command } from "../shared/notifications";
import { randomBytes, randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { engines, isolatedDatabase } from "./isolated";
import {
  migrateAtStartup,
  readMigrations,
} from "../server/src/database/migrations";
import { annual } from "../server/src/annual/store";
import { bookSchema, type RequestBody } from "../shared/annual/model";
import { balance } from "../shared/annual/money";
import { discipline } from "../server/src/discipline/store";
import { snapshot, type DisciplineRequest } from "../shared/discipline";

it("0022 upgrades once; cash reversals preserve identity and habit commands require exact signed history", async () => {
  const isolated = await isolatedDatabase(engines.at(-1)!.image);
  const db = isolated.db;
  try {
    const plan = (await readMigrations("database/migrations")).slice(0, 22);
    await migrateAtStartup(db, plan.slice(0, 21));
    const session = randomBytes(32).toString("hex");
    await db.withSession(async (_, c) => {
      await c.execute(
        "INSERT INTO workspace_years(year_number) VALUES(2027),(2028)",
      );
      await c.execute(
        "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2027,'Africa/Casablanca','MAD',24)",
      );
      await c.execute(
        "INSERT INTO owner_sessions(token_hash,expires_ms) VALUES(?,?)",
        [session, Date.now() + 600000],
      );
    });
    const year = 2027,
      today = "2027-04-15";
    const clock = () => new Date(today + "T11:00Z");
    const access = { database: db, hash: "test", origin: "", clock };
    const ledger = async (input: RequestBody) =>
      bookSchema.parse(await annual(access, session, input));
    const put = {
      id: randomUUID(),
      kind: "earned" as const,
      name: "تجربة",
      amount: "40001",
      day: today,
      time: "09:10",
    };
    const first = {
      year,
      revision: 0,
      request: randomUUID(),
      put,
    };
    const saved = await ledger(first);
    expect(await migrateAtStartup(db, plan)).toBe(1);
    expect(await migrateAtStartup(db, plan)).toBe(0);
    const { after, signature } = saved.receipt!;
    const undo = {
      year,
      revision: after,
      request: randomUUID(),
      reverse: after,
      signature,
      redo: false,
    };
    const empty = await ledger(undo);
    expect(balance(empty.entries).cash).toBe(0n);
    const retry = await ledger(first);
    expect(retry.receipt).toBeUndefined();
    expect(retry.revision).toBe(empty.revision);
    expect(balance(retry.entries).cash).toBe(0n);
    expect((await ledger(undo)).revision).toBe(empty.revision);
    const again = await ledger({
      ...undo,
      request: randomUUID(),
      revision: empty.revision,
      redo: true,
    });
    expect(balance(again.entries).cash).toBe(40001n);
    expect(again.entries.filter((e) => e.id === put.id)).toHaveLength(1);
    const correction = await ledger({
      year,
      request: randomUUID(),
      revision: again.revision,
      put: { ...put, amount: "60002" },
    });
    expect(
      await annual(access, session, {
        ...undo,
        request: randomUUID(),
        revision: again.revision,
      }),
    ).toBe("stale");
    const restored = await ledger({
      ...undo,
      request: randomUUID(),
      revision: correction.revision,
      reverse: correction.receipt!.after,
      signature: correction.receipt!.signature,
    });
    expect(balance(restored.entries).cash).toBe(40001n);
    const removed = await ledger({
      year,
      revision: restored.revision,
      request: randomUUID(),
      remove: put.id,
    });
    const undeleted = await ledger({
      ...undo,
      request: randomUUID(),
      revision: removed.revision,
      reverse: removed.receipt!.after,
      signature: removed.receipt!.signature,
    });
    expect(balance(undeleted.entries).cash).toBe(40001n);
    const habits = async (input: DisciplineRequest) =>
      snapshot.parse(await discipline(db, session, input, clock));
    const initial = await habits({ year });
    const h = await habits({
      year,
      today,
      revision: initial.revision,
      change: { kind: "create", name: "تجربة", mask: 127 },
    });
    const back = {
      year,
      today,
      revision: h.revision,
      reverse: h.receipt!,
      redo: false,
    };
    expect(
      await discipline(
        db,
        session,
        { ...back, reverse: { ...back.reverse, signature: "0".repeat(64) } },
        clock,
      ),
    ).toBe("STALE");
    const hidden = await habits(back);
    expect(hidden.habits).toEqual(initial.habits);
    const visible = await habits({
      ...back,
      revision: hidden.revision,
      redo: true,
    });
    expect(visible.habits).toEqual(h.habits);
    const mark = await habits({
      year,
      today,
      revision: visible.revision,
      change: {
        kind: "mark",
        id: h.receipt!.inverse.id,
        day: today,
        done: true,
      },
    });
    expect(
      (
        await habits({
          ...back,
          revision: mark.revision,
          reverse: mark.receipt!,
        })
      ).habits,
    ).toEqual(visible.habits);
    const notice = (cmd: Command) => act(access, session, "", cmd);
    const key = randomUUID();
    expect(
      await notice({
        action: "remind",
        reminder: {
          key,
          title: "تذكير",
          note: "",
          at: "2027-05-01T12:30",
          revision: 0,
        },
      }),
    ).toEqual({ ok: true });
    expect(await notice({ action: "cancel", key, revision: 1 })).toEqual({
      ok: true,
    });
    expect(await notice({ action: "reactivate", key, revision: 2 })).toEqual({
      ok: true,
    });
    expect(await notice({ action: "reactivate", key, revision: 2 })).toBe(409);
    await db.withSession(async (_, c) => {
      for (const seen of [0, 1, 0])
        await c.execute(
          "INSERT INTO notification_inbox(event_key,category,detail,created_ms,seen,removed) VALUES(?, 'personal','',?,?,0)",
          [randomUUID(), Date.now(), seen],
        );
    });
    const read = await notice({ action: "readAll", through: 3 });
    const edit = inboxEdit.parse((read as { edit: unknown }).edit);
    expect(edit.ids).toEqual([1, 3]);
    expect(await notice({ action: "replayInbox", edit, redo: false })).toEqual({
      ok: true,
    });
    await notice({ action: "remove", id: 1 });
    expect(await notice({ action: "replayInbox", edit, redo: true })).toBe(409);
    expect(await notice({ action: "count" })).toEqual({ unread: 1 });
  } finally {
    await isolated.close();
  }
}, 120000);
