import { randomBytes, randomUUID } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { it, expect, vi } from "vitest";
import { engines, isolatedDatabase } from "./isolated";
import { act } from "../server/src/notifications/actions";
import * as push from "../server/src/notifications/push";
import { write } from "../server/src/notifications/db";
import { ownerStore } from "../server/src/owner/store";

// Advance only the one-shot test delay. Leave database deadlines untouched.
const pending: (() => Promise<void>)[] = [];
vi.mock("node:timers/promises", async (original) => {
  const timers = await original<typeof import("node:timers/promises")>();
  return {
    ...timers,
    setTimeout: (ms: number, value?: unknown, opts?: { ref?: boolean }) =>
      ms === 30000 && opts?.ref === false
        ? {
            then(callback: () => Promise<void>) {
              pending.push(callback);
              return Promise.resolve();
            },
          }
        : timers.setTimeout(ms, value, opts),
  };
});

it("isolates immediate and locked-screen tests across phones, expiry, replacement, revocation and logout", async () => {
  const fixture = await isolatedDatabase(engines.at(-1)!.image);
  const db = fixture.db;
  const sent = vi.spyOn(push, "send").mockResolvedValue("sent");
  try {
    await fixture.bootstrap();
    const keys = generateVAPIDKeys();
    vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
    vi.stubEnv("VAPID_SUBJECT", "https://example.org");
    const session = push.hash(randomUUID()),
      otherSession = push.hash(randomUUID());
    let now = Date.now();
    const access = {
      database: db,
      origin: "",
      hash: "test",
      clock: () => new Date(now),
    };
    await db.withSession(async (_, c) => {
      await write(c, "INSERT INTO workspace_years(year_number) VALUES(2027)");
      await write(
        c,
        "INSERT INTO owner_settings(id,active_year,time_zone,currency,hour_cycle) VALUES(1,2027,'Africa/Casablanca','MAD',24)",
      );
      for (const token of [session, otherSession])
        await write(
          c,
          "INSERT INTO owner_sessions(token_hash,expires_ms) VALUES(?,?)",
          [token, now + 600000],
        );
    });
    function browser(host: string) {
      const subscription = {
        endpoint: "https://" + host + "/push/" + randomUUID(),
        keys: {
          auth: randomBytes(16).toString("base64url"),
          p256dh: generateVAPIDKeys().publicKey,
        },
      };
      const id = push.hash(subscription.endpoint);
      return {
        id,
        async subscribe(token: string, current = "") {
          expect(
            await act(access, token, current, {
              action: "subscribe",
              label: "متصفح",
              subscription,
            }),
          ).toEqual({ registered: id });
        },
      };
    }
    const phone = browser("fcm.googleapis.com"),
      other = browser("updates.push.services.mozilla.com");
    await other.subscribe(otherSession);
    await phone.subscribe(session);
    const request = { action: "test", device: phone.id, delay: 30 } as const;
    const schedule = () => act(access, session, phone.id, request);
    const devices = async () => {
      const result = await act(access, otherSession, other.id, {
        action: "settings",
      });
      if (typeof result === "number" || !("devices" in result))
        throw Error("missing settings");
      return result.devices.map((d) => d.id).sort();
    };
    expect(
      await act(access, session, phone.id, { ...request, device: other.id }),
    ).toBe(403);
    expect(await schedule()).toEqual({ scheduled: true });
    expect(await schedule()).toBe(429);
    expect(sent).not.toHaveBeenCalled();
    await pending.shift()!();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![0]).toBe(phone.id);
    expect(sent.mock.calls[0]![3]).toBe(true);
    now += 61000;
    sent.mockResolvedValueOnce("expired");
    expect(
      await act(access, session, phone.id, {
        action: "test",
        device: phone.id,
      }),
    ).toBe(410);
    expect(await devices()).toEqual([other.id]);
    await phone.subscribe(session);
    for (const action of ["replace", "revoke", "logout"]) {
      now += 61000;
      expect(await schedule()).toEqual({ scheduled: true });
      if (action === "logout") await ownerStore(db).revoke(session);
      else {
        if (action === "revoke")
          await act(access, session, phone.id, {
            action: "revoke",
            device: phone.id,
          });
        await phone.subscribe(session, phone.id);
      }
      await pending.shift()!();
      expect(sent).toHaveBeenCalledTimes(2);
    }
    expect(await devices()).toEqual([other.id]);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await fixture.close();
  }
}, 120000);
