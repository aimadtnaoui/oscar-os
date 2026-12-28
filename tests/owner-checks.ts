import { checkTransition } from "./transition-checks";
import { checkAnnual } from "./annual-checks";
import { checkDiscipline } from "./discipline-checks";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { expect } from "vitest";
import { createApp } from "../server/src/app";
import { createDatabase } from "../server/src/database/database";
import { hashPassword } from "../server/src/owner/password";
import { attempts, sessions } from "../server/src/owner/schema";
import { ownerStore } from "../server/src/owner/store";
import { workspace } from "../shared/workspace";
import type { isolatedDatabase } from "./isolated";

export async function checkOwner({
  db,
  url,
  serverKey,
}: Awaited<ReturnType<typeof isolatedDatabase>>) {
  const password = randomBytes(24).toString("hex");
  const origin = "https://oscaros.store";
  let day = "2027-01-04";
  const access = {
    clock: () => new Date(day + "T12:00Z"),
    hash: await hashPassword(password),
    origin,
    database: db,
  };
  const app = createApp("client/public", db.ready, access).listen(
    0,
    "127.0.0.1",
  );
  const reader = createDatabase(url, serverKey);
  try {
    await once(app, "listening");
    const address = app.address();
    if (!address || typeof address === "string")
      throw new Error("Test server unavailable");
    const api = "http://127.0.0.1:" + address.port + "/api/";
    let cookie = "";
    function send(path: string, body?: unknown, source = origin, header = "1") {
      return fetch(api + path, {
        ...(body === undefined
          ? {}
          : {
              method: path === "settings" ? "PUT" : "POST",
              body: JSON.stringify(body),
            }),
        headers: {
          "content-type": "application/json",
          origin: source,
          cookie,
          "x-oscar": header,
        },
      });
    }
    expect(await (await send("session")).json()).toBeNull();
    expect((await send("register", {})).status).toBe(404);
    expect((await send("settings", {})).status).toBe(401);
    expect((await send("years", {})).status).toBe(401);
    expect((await send("discipline", { year: 2027 })).status).toBe(401);
    expect((await send("annual", { year: 2027 })).status).toBe(401);
    expect(
      (await send("login", { password }, "https://other.invalid")).status,
    ).toBe(403);
    expect((await send("login", { password }, origin, "")).status).toBe(403);
    expect((await send("login", { password: password + "!" })).status).toBe(
      401,
    );
    const login = await send("login", { password });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get("set-cookie")!;
    for (const attr of [
      "__Host-oscar=",
      "HttpOnly",
      "SameSite=Strict",
      "Secure",
      "Path=/",
      "Max-Age=86400",
    ])
      expect(setCookie.includes(attr)).toBe(true);
    cookie = setCookie.split(";")[0]!;
    const token = cookie.split("=")[1]!;
    const first = workspace.parse(await login.json());
    expect(first.settings).toEqual({
      activeYear: 2027,
      timeZone: "Africa/Casablanca",
      currency: "MAD",
      hourCycle: 24,
      revision: 1,
    });
    expect(first.years).toEqual([2027]);
    const photoKey = await checkAnnual(send);
    await checkDiscipline(send, reader, (value) => {
      day = value;
    });
    const rows = await reader.withSession((orm) =>
      orm.select().from(sessions).execute(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash === token).toBe(false);
    expect(
      (await send("settings", { ...first.settings, activeYear: 2028 })).status,
    ).toBe(400);
    expect(
      (await send("settings", { ...first.settings, timeZone: "bad" })).status,
    ).toBe(400);
    expect((await send("years", { year: 2029, revision: 1 })).status).toBe(400);
    const concurrent = await Promise.all(
      [1, 2].map(() => send("years", { year: 2028, revision: 1 })),
    );
    expect(concurrent.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    const next = workspace.parse(await (await send("session")).json());
    expect(next.years).toEqual([2027, 2028]);
    expect(next.settings.activeYear).toBe(2028);
    const nextBook = await (await send("annual", { year: 2028 })).json();
    expect(nextBook.entries).toEqual([
      {
        kind: "opening",
        id: "opening",
        day: "2028-01-01",
        amount: "350",
        carriedFrom: 2027,
      },
    ]);
    expect(nextBook.catalog.sources).toContain("one-time");
    expect((await send("discipline", { year: 2027 })).status).toBe(409);
    const carried = await (await send("discipline", { year: 2028 })).json();
    expect(carried.habits).toHaveLength(6);
    expect((await send("settings", first.settings)).status).toBe(409);
    const edit = {
      ...next.settings,
      activeYear: 2027,
      currency: "EUR",
      timeZone: "UTC",
      hourCycle: 12,
    };
    expect((await send("settings", edit, "https://other.invalid")).status).toBe(
      403,
    );
    expect((await send("settings", edit)).status).toBe(200);
    const saved = { ...edit, revision: 3 };
    const persisted = await ownerStore(reader).workspace(rows[0]!.tokenHash);
    expect(persisted).toMatchObject({ settings: saved, years: [2027, 2028] });
    const prior = cookie;
    const relogin = await send("login", { password });
    expect(workspace.parse(await relogin.json()).settings).toEqual(saved);
    expect(await (await send("session")).json()).toBeNull();
    cookie = relogin.headers.get("set-cookie")!.split(";")[0]!;
    expect(cookie === prior).toBe(false);
    day = "2028-03-02";
    await checkTransition(send, workspace.parse(persisted).settings);
    expect((await send("logout", {})).status).toBe(204);
    expect((await send("annual/image/" + photoKey)).status).toBe(404);
    expect(await (await send("session")).json()).toBeNull();
    const last = await send("login", { password });
    cookie = last.headers.get("set-cookie")!.split(";")[0]!;
    await db.withSession(async (orm) => {
      await orm.update(sessions).set({ expiresMs: Date.now() - 1 });
    });
    expect((await send("settings", saved)).status).toBe(401);
    expect(await (await send("session")).json()).toBeNull();
    await db.withSession(async (orm) => {
      await orm.update(attempts).set({ attempts: 5 });
    });
    expect(
      (await send("login", { password: password.slice(0, 3) })).status,
    ).toBe(401);
    const limited = await send("login", { password });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  } finally {
    await reader.close();
    await app[Symbol.asyncDispose]();
  }
}
