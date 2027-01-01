import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { it, expect, vi } from "vitest";
import { createApp } from "../server/src/app";
import { hashPassword } from "../server/src/owner/password";
import { engines, isolatedDatabase, closeBrowserServer } from "./isolated";
import {
  migrateAtStartup,
  readMigrations,
} from "../server/src/database/migrations";
import { digest, waitMinutes } from "../server/src/owner/auth";
import type { Device } from "../shared/auth";
it("guards owner setup, leases, trust, independent recovery, revocation, lockouts and PIN rollover", async () => {
  const isolated = await isolatedDatabase(engines.at(-1)!.image);
  const db = isolated.db,
    password = randomBytes(24).toString("hex");
  const access = {
    database: db,
    origin: "https://oscaros.store",
    hash: await hashPassword(password),
  };
  const app = createApp("client/public", db.ready, access).listen(
    0,
    "127.0.0.1",
  );
  try {
    vi.stubEnv("AUTH_PEPPER", "");
    await once(app, "listening");
    const addr = app.address();
    if (!addr || typeof addr === "string") throw Error();
    const files = await readMigrations("database/migrations");
    await migrateAtStartup(db, files.slice(0, 25));
    expect(await migrateAtStartup(db, files)).toBe(files.length - 25);
    expect(await migrateAtStartup(db, files)).toBe(0);
    const browser = () => {
      const jar = new Map<string, string>();
      return {
        jar,
        async send(
          payload?: Record<string, unknown>,
          path = payload ? "auth" : "session",
          origin = access.origin,
          keep = true,
        ) {
          const r = await fetch(
            "http://127.0.0.1:" + addr.port + "/api/" + path,
            {
              headers: {
                origin,
                "X-Oscar": "1",
                "content-type": "application/json",
                cookie: [...jar.values()].join("; "),
              },
              ...(payload
                ? { method: "POST", body: JSON.stringify(payload) }
                : {}),
            },
          );
          if (keep)
            for (const line of r.headers.getSetCookie()) {
              const pair = line.split(";")[0]!;
              jar.set(pair.split("=")[0]!, pair);
            }
          return r;
        },
      };
    };
    const a = browser(),
      b = browser(),
      untrusted = browser();
    const login = (value: string) => a.send({ password: value }, "login");
    const first = await login(password);
    expect(first.status).toBe(200);
    const setup = {
      action: "setup",
      current: password,
      pin: "0421",
      words: ["عبارة تجريبية طويلة", "Synthetic passphrase"],
      answer: "03/2011",
      trust: true,
    };
    expect((await a.send(setup)).status).toBe(503);
    const pepper = randomBytes(32).toString("hex");
    vi.stubEnv("AUTH_PEPPER", pepper);
    expect((await a.send(setup, "auth", "https://invalid.test")).status).toBe(
      403,
    );
    expect((await untrusted.send(setup)).status).toBe(401);
    expect((await a.send({ ...setup, pin: "421" })).status).toBe(400);
    expect((await a.send({ ...setup, words: ["  "] })).status).toBe(400);
    expect(
      (await a.send({ ...setup, words: Array(9).fill("test") })).status,
    ).toBe(400);
    const old = browser();
    for (const pair of a.jar) old.jar.set(...pair);
    const configured = await a.send(setup);
    expect(configured.status).toBe(200);
    const info = JSON.parse(configured.headers.get("X-Oscar-Access")!);
    expect(info).toMatchObject({ pin: true, minutes: 2, trusted: true });
    expect(await (await old.send()).json()).toBeNull();
    expect((await login(password)).status).toBe(401);
    expect(
      (await untrusted.send({ action: "question", answer: setup.answer }))
        .status,
    ).toBe(401);
    const lock = { device: info.device, action: "lock" };
    expect(await (await a.send({ ...lock, action: "pause" })).json()).toEqual({
      minutes: 2,
      remainingMs: 120000,
    });
    const timeout = (minutes: number) =>
      a.send({ action: "timeout", minutes, current: setup.pin });
    expect((await timeout(-1)).status).toBe(204);
    expect(
      (await (await a.send({ ...lock, action: "pulse" })).json()).remainingMs,
    ).toBeGreaterThan(23 * 3600000);
    expect((await timeout(2)).status).toBe(204);
    const expired = browser();
    const beforeExpiry = await expired.send({ password: setup.pin }, "login");
    const stale = JSON.parse(
      beforeExpiry.headers.get("X-Oscar-Access")!,
    ).device;
    await db.withSession((_, c) =>
      c.execute(
        "UPDATE owner_sessions SET expires_ms=1 WHERE token_hash IN (SELECT session_hash FROM owner_devices WHERE public_id=?)",
        [stale],
      ),
    );
    expect(
      (await expired.send({ action: "pulse", device: stale })).status,
    ).toBe(401);
    expect(await (await expired.send()).json()).toBeNull();
    await expired.send({}, "logout");
    expect((await a.send(lock)).status).toBe(204);
    expect((await a.send({ ...lock, action: "pulse" })).status).toBe(401);
    expect((await a.send({ year: 2027 }, "annual")).status).toBe(401);
    expect((await a.send({ query: "اختبار" }, "search")).status).toBe(401);
    expect((await a.send(undefined, "vault/security/keys")).status).toBe(401);
    expect((await login(setup.pin)).status).toBe(200);
    expect(
      (await b.send({ password: setup.pin, trust: true }, "login")).status,
    ).toBe(200);
    const list = (await (
      await a.send({ action: "devices" })
    ).json()) as Device[];
    expect(list.length).toBe(2);
    const other = list.find((x) => !x.current)!;
    expect(
      (await a.send({ action: "revoke", current: setup.pin, device: other.id }))
        .status,
    ).toBe(204);
    expect(await (await b.send()).json()).toBeNull();
    expect(
      (await b.send({ action: "question", answer: setup.answer })).status,
    ).toBe(401);
    const wrong = { password: "2211" };
    for (let i = 0; i < 4; i++)
      expect((await b.send(wrong, "login")).status).toBe(401);
    const blocked = await b.send(wrong, "login");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("60");
    const limits = async () =>
      db.withSession(
        async (_, c) =>
          (
            await c.execute("SELECT * FROM owner_limits WHERE channel='pin'")
          )[0],
      );
    const before = await limits();
    expect((await login(setup.pin)).status).toBe(429);
    expect(await limits()).toEqual(before);
    for (let i = 1; i <= 3; i++)
      expect(
        (await a.send({ action: "question", answer: "02/2010" })).status,
      ).toBe(i < 3 ? 401 : 429);
    expect(
      (await a.send({ action: "question", answer: setup.answer })).status,
    ).toBe(429);
    // Reproduce the unversioned record saved by the original OSCAR-21.
    const legacyHash = await hashPassword(
      digest(pepper, "oscar-owner-v1:word:syntheticpassphrase"),
    );
    await db.withSession((_, c) =>
      c.execute("UPDATE owner_auth SET word_hashes=? WHERE id=1", [
        JSON.stringify([legacyHash]),
      ]),
    );
    expect(
      (await b.send({ action: "word", word: "SYNTHETIC-passphrase" })).status,
    ).toBe(204);
    const reset = { action: "reset", pin: "0003" };
    expect((await a.send(reset)).status).toBe(401);
    expect((await b.send(reset, "auth", access.origin, false)).status).toBe(
      204,
    );
    expect((await b.send(reset)).status).toBe(401);
    expect(await (await a.send()).json()).toBeNull();
    expect((await login(setup.pin)).status).toBe(401);
    const fresh = await a.send({ password: reset.pin, trust: true }, "login");
    expect(fresh.status).toBe(200);
    expect(await limits()).toEqual([]);
    const device = JSON.parse(fresh.headers.get("X-Oscar-Access")!).device;
    expect(
      (await a.send({ action: "timeout", current: reset.pin, minutes: 0 }))
        .status,
    ).toBe(204);
    expect((await a.send({ action: "pause", device })).status).toBe(204);
    expect(await (await a.send()).json()).toBeNull();
    expect(
      (await a.send({ action: "question", answer: setup.answer })).status,
    ).toBe(204);
    expect((await a.send({ action: "reset", pin: "0799" })).status).toBe(204);
    expect((await login("0799")).status).toBe(200);
    expect(
      (await a.send({ action: "pin", current: "0799", pin: "0009" })).status,
    ).toBe(200);
    expect((await login("0009")).status).toBe(200);
    const update = {
      action: "words",
      current: "0009",
      words: [" QxTst ", "qxtst", "تجربة", "x y"],
    };
    expect((await a.send({ ...update, current: "0008" })).status).toBe(401);
    expect((await a.send(update)).status).toBe(200);
    const recover = (word: string) => b.send({ action: "word", word });
    expect((await recover("SYNTHETIC-passphrase")).status).toBe(401);
    expect((await recover("qXtSt")).status).toBe(204);
    expect((await recover(" تجربة ")).status).toBe(204);
    expect((await recover("x y")).status).toBe(204);
    expect((await recover("xy")).status).toBe(401);
    expect((await untrusted.send({ action: "word", word: "x-y" })).status).toBe(
      401,
    );
    const wordBlock = await recover("x");
    expect(wordBlock.status).toBe(429);
    expect(wordBlock.headers.get("retry-after")).toBe("1800");
    expect((await recover("تجربة")).status).toBe(429);
    expect((await login("0009")).status).toBe(200);
    expect(
      [4, 5, 7, 8, 9, 10, 14, 15, 16, 100].map((n) => waitMinutes("pin", n)),
    ).toEqual([0, 1, 1, 5, 5, 15, 15, 30, 30, 30]);
  } finally {
    vi.unstubAllEnvs();
    await closeBrowserServer(app);
    await isolated.close();
  }
}, 180000);
