import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { OwnerAccess } from "./routes.js";
import { issue, lifetime, reserveLegacy } from "./store.js";
import { hashPassword, verifyPassword } from "./password.js";
import { rows, write, type Connection } from "../notifications/db.js";
import {
  pin,
  normalizeWord,
  type AuthAction,
  type Device,
  type AuthMode,
} from "../../../shared/auth.js";
import type { Workspace } from "../../../shared/workspace.js";

const minute = 60000;
const trustedLifetime = 30 * lifetime;
const random = () => randomBytes(32).toString("base64url");
export const digest = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest("hex");
export const authPepper = () => {
  const value = process.env.AUTH_PEPPER;
  return value &&
    /^[0-9a-f]{64}$/i.test(value) &&
    value !== process.env.VAULT_PEPPER
    ? value
    : undefined;
};
type Channel = "pin" | "word" | "question";
export function waitMinutes(channel: Channel, n: number) {
  if (channel !== "pin") return n >= 3 ? 30 : 0;
  return n >= 15 ? 30 : n >= 10 ? 15 : n >= 8 ? 5 : n >= 5 ? 1 : 0;
}
export function deviceLabel(ua: string) {
  const os = /iPad|iPhone|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows NT/.test(ua)
        ? "Windows"
        : /Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  const agent = /Edg(A|iOS)?\//.test(ua)
    ? "Edge"
    : /Firefox|FxiOS/.test(ua)
      ? "Firefox"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /OPR\//.test(ua)
          ? "Opera"
          : /Chrome|CriOS/.test(ua)
            ? "Chrome"
            : /Version\/.+Safari/.test(ua)
              ? "Safari"
              : "";
  const kind = /iPad/.test(ua)
    ? "جهاز لوحي"
    : /iPhone|Android.+Mobile/.test(ua)
      ? "هاتف"
      : ["Windows", "macOS", "Linux"].includes(os)
        ? "حاسوب"
        : "";
  return [kind, os, agent].filter(Boolean).join(" · ") || "متصفح غير محدّد";
}
type Identity = {
  key: string;
  trusted: string;
  ticket: string;
  push: string;
  ua: string;
};

type Result = {
  status: number;
  retry?: number;
  mode?: AuthMode;
  session?: string;
  trust?: string;
  ticket?: string;
  body?: Workspace | Device[] | { remainingMs: number; minutes: number };
};
const failure = (status = 401): Result => ({ status });
const success = { status: 204 };
const locked = (retry: number): Result => ({ status: 429, retry });
function expiry(now: number, minutes: number, login: number) {
  return Math.min(
    login + lifetime,
    minutes < 0 ? Infinity : now + (minutes === 0 ? 1 : minutes) * minute,
  );
}
async function trustedDevice(c: Connection, trust: string, now: number) {
  if (!trust) return;
  const [d] = await rows(
    c,
    "SELECT session_hash FROM owner_devices WHERE trust_hash=? AND trust_until>?",
    [trust, now],
  );
  return d?.session_hash as string | undefined;
}
export async function mode(
  access: OwnerAccess,
  id: Identity,
): Promise<AuthMode> {
  return access.database.withSession(async (_, c) => {
    const [a] = await rows(
      c,
      "SELECT lock_minutes FROM owner_auth WHERE id=1 AND pin_hash IS NOT NULL",
    );
    const [d] = id.key
      ? await rows(
          c,
          "SELECT public_id FROM owner_devices WHERE session_hash=?",
          [id.key],
        )
      : [];
    return {
      // MySQL and MariaDB can encode a computed false value differently.
      pin: !!a,
      ready: !!authPepper(),
      minutes: Number(a?.lock_minutes ?? 2),
      device: d?.public_id ?? "",
      trusted: !!(await trustedDevice(c, id.trusted, Date.now())),
    };
  });
}
// A pulse can only renew an unexpired server lease. Every existing private
// reader (including images and streams) already enforces owner_sessions.
async function presence(
  access: OwnerAccess,
  key: string,
  cmd: Extract<
    AuthAction,
    { device: string; action: "pulse" | "pause" | "lock" }
  >,
): Promise<Result> {
  return access.database.withSession((db, c) =>
    db.transaction(async () => {
      const [auth] = await rows(
        c,
        "SELECT lock_minutes FROM owner_auth WHERE id=1 AND pin_hash IS NOT NULL FOR UPDATE",
      );
      if (!auth) return failure();
      const [s] = await rows(
        c,
        "SELECT s.expires_ms,d.login_ms FROM owner_sessions s JOIN owner_devices d ON d.session_hash=s.token_hash WHERE s.token_hash=? AND d.public_id=? FOR UPDATE",
        [key, cmd.device],
      );
      const now = Date.now();
      if (!s || Number(s.expires_ms) <= now) return failure();
      const minutes = Number(auth.lock_minutes);
      if (cmd.action === "lock" || (cmd.action === "pause" && minutes === 0)) {
        await write(c, "DELETE FROM owner_sessions WHERE token_hash=?", [key]);
        return success;
      }
      const limit = expiry(now, minutes, Number(s.login_ms));
      await write(
        c,
        "UPDATE owner_sessions SET expires_ms=? WHERE token_hash=?",
        [limit, key],
      );
      await write(
        c,
        "UPDATE owner_devices SET active_ms=? WHERE session_hash=?",
        [now, key],
      );
      return { status: 200, body: { remainingMs: limit - now, minutes } };
    }),
  );
}
export async function revokeAll(c: Connection) {
  await write(c, "DELETE FROM owner_sessions");
  await write(c, "DELETE FROM owner_devices");
  await write(c, "DELETE FROM owner_limits");
  await write(c, "DELETE FROM login_window");
}
// Serialize credential transitions and failed-attempt counters across instances.
// Expected failures return a result so their counter update commits atomically.
export async function authenticate(
  access: OwnerAccess,
  id: Identity,
  cmd: AuthAction,
): Promise<Result> {
  if (cmd.action === "pause" || cmd.action === "pulse" || cmd.action === "lock")
    return presence(access, id.key, cmd);
  return access.database.withSession((db, c) =>
    db.transaction(async (tx): Promise<Result> => {
      await write(
        c,
        "INSERT INTO owner_auth(id,lock_minutes) VALUES(1,2) ON DUPLICATE KEY UPDATE id=id",
      );
      const [a] = await rows(
        c,
        "SELECT * FROM owner_auth WHERE id=1 FOR UPDATE",
      );
      if (!a) throw Error();
      const pepper = authPepper();
      const active = !!a.pin_hash;
      const now = Date.now();
      const session = async () =>
        !!id.key &&
        (
          await rows(
            c,
            "SELECT 1 FROM owner_sessions WHERE token_hash=? AND expires_ms>? FOR UPDATE",
            [id.key, Date.now()],
          )
        ).length > 0;
      if (cmd.action === "devices") {
        if (!(await session())) return failure();
        const list = await rows(
          c,
          "SELECT d.*,s.expires_ms FROM owner_devices d LEFT JOIN owner_sessions s ON d.session_hash=s.token_hash WHERE d.login_ms>? OR d.trust_until>? ORDER BY d.active_ms DESC",
          [now - lifetime, now],
        );
        return {
          status: 200,
          body: list.map((d): Device => ({
            id: d.public_id,
            label: d.label,
            login: Number(d.login_ms),
            seen: Number(d.active_ms),
            current: id.key === d.session_hash,
            trusted: Number(d.trust_until) > now,
            active: Number(d.expires_ms) > now,
          })),
        };
      }
      if ((active || cmd.action === "setup") && !pepper) return failure(503);
      const protect = (kind: Channel, value: string) =>
        ownerProof(pepper!, kind, value);
      const encode = (kind: Channel, value: string) =>
        hashPassword(protect(kind, value));
      async function encodeWords(words: string[]) {
        const hashes = [];
        for (const value of words) hashes.push(await encode("word", value));
        return JSON.stringify({ version: 2, hashes });
      }
      function verifyWord(value: string, record: string) {
        const stored = JSON.parse(record);
        // Existing arrays used a different normalizer. Keep their exact
        // matching rules until the owner explicitly replaces the variants.
        if (Array.isArray(stored)) {
          const legacy = value
            .normalize("NFKC")
            .toLowerCase()
            .replace(/[\s\p{Pd}_]+/gu, "");
          return verify("word", legacy, stored);
        }
        if (stored?.version !== 2 || !Array.isArray(stored.hashes))
          throw Error();
        return verify("word", normalizeWord(value), stored.hashes);
      }
      const verify = (kind: Channel, value: string, hashes: string[]) =>
        verifyOwner(c, pepper!, kind, value, hashes);
      async function check(value: string) {
        if (active)
          return pin.safeParse(value).success
            ? verify("pin", value, [a!.pin_hash])
            : failure();
        const retry = await reserveLegacy(tx);
        if (retry) return locked(retry);
        if (!(await verifyPassword(value, access.hash))) return failure();
        return;
      }
      const trusted = await trustedDevice(c, id.trusted, now);
      async function signIn(
        trust: boolean,
        enabled: boolean,
        minutes: number,
      ): Promise<Result> {
        const session = random(),
          key = digest(access.hash, session),
          device = randomUUID(),
          proof = trust ? random() : "";
        const login = Date.now();
        if (id.key || trusted) {
          await write(
            c,
            "DELETE FROM owner_devices WHERE session_hash IN (?,?)",
            [id.key, trusted ?? ""],
          );
          if (trusted)
            await write(c, "DELETE FROM owner_sessions WHERE token_hash=?", [
              trusted,
            ]);
        }
        const body = await issue(
          tx,
          key,
          id.key,
          enabled ? expiry(login, minutes, login) : login + lifetime,
        );
        if (typeof body === "string") throw Error();
        await c.execute(
          "INSERT INTO owner_devices(session_hash,public_id,label,login_ms,active_ms,trust_hash,trust_until) VALUES(?,?,?,?,?,?,?)",
          [
            key,
            device,
            deviceLabel(id.ua),
            login,
            login,
            proof ? digest(access.hash, "trust:" + proof) : null,
            trust ? login + trustedLifetime : 0,
          ],
        );
        await write(
          c,
          "DELETE FROM owner_devices WHERE login_ms<=? AND trust_until<=?",
          [login - lifetime, login],
        );
        if (id.push)
          await write(
            c,
            "UPDATE push_devices SET session_id=? WHERE device_id=?",
            [key, id.push],
          );
        return {
          status: 200,
          body,
          session,
          trust: proof,
          mode: {
            pin: enabled,
            minutes,
            ready: !!pepper,
            device,
            trusted: trust,
          },
        };
      }
      if (cmd.action === "login") {
        const err = await check(cmd.password);
        if (err) return err;
        return signIn(
          active && (!!trusted || !!cmd.trust),
          active,
          Number(a.lock_minutes),
        );
      }
      if (cmd.action === "setup") {
        if (active || !(await session())) return failure();
        const err = await check(cmd.current);
        if (err) return err;
        const args = [
          await encode("pin", cmd.pin),
          await encodeWords(cmd.words),
          await encode("question", cmd.answer),
        ];
        if (!(await session())) return failure();
        await write(
          c,
          "UPDATE owner_auth SET pin_hash=?,word_hashes=?,answer_hash=? WHERE id=1",
          args,
        );
        await revokeAll(c);
        return signIn(!!cmd.trust, true, 2);
      }
      if (!active) return failure();
      if (cmd.action === "word" || cmd.action === "question") {
        if (cmd.action === "question" && !trusted) return failure();
        const err =
          cmd.action === "word"
            ? await verifyWord(cmd.word, a.word_hashes)
            : await verify("question", cmd.answer, [a.answer_hash]);
        if (err) return err;
        const ticket = random();
        await c.execute(
          "UPDATE owner_auth SET recovery_hash=?,recovery_until=?,recovery_device=? WHERE id=1",
          [
            digest(access.hash, "reset:" + ticket),
            Date.now() + 5 * minute,
            cmd.action === "question" ? trusted! : null,
          ],
        );
        return { ...success, ticket };
      }
      async function clearTicket() {
        await write(
          c,
          "UPDATE owner_auth SET recovery_hash=NULL,recovery_until=NULL,recovery_device=NULL WHERE id=1",
        );
      }
      if (cmd.action === "reset") {
        if (
          !id.ticket ||
          id.ticket !== a.recovery_hash ||
          Number(a.recovery_until) <= now ||
          (a.recovery_device && a.recovery_device !== trusted)
        )
          return failure();
        await write(c, "UPDATE owner_auth SET pin_hash=? WHERE id=1", [
          await encode("pin", cmd.pin),
        ]);
        await clearTicket();
        await revokeAll(c);
        return { ...success, trust: "", ticket: "" };
      }
      if (!("current" in cmd) || !(await session())) return failure();
      const err = await check(cmd.current);
      if (err) return err;
      if (!(await session())) return failure();
      if (cmd.action === "revoke") {
        const selected = await rows(
          c,
          "SELECT session_hash FROM owner_devices WHERE session_hash<>? AND (?='others' OR public_id=?)",
          [id.key, cmd.device, cmd.device],
        );
        for (const row of selected) {
          await write(c, "DELETE FROM owner_sessions WHERE token_hash=?", [
            row.session_hash,
          ]);
          await write(c, "DELETE FROM owner_devices WHERE session_hash=?", [
            row.session_hash,
          ]);
          await write(
            c,
            "UPDATE push_devices SET sealed=NULL WHERE session_id=?",
            [row.session_hash],
          );
        }
        await clearTicket();
        return success;
      }
      if (cmd.action === "timeout") {
        await write(c, "UPDATE owner_auth SET lock_minutes=? WHERE id=1", [
          cmd.minutes,
        ]);
        // Shorten any other live leases without reviving a locked browser.
        await write(
          c,
          "UPDATE owner_sessions SET expires_ms=LEAST(expires_ms,?) WHERE expires_ms>?",
          [expiry(now, cmd.minutes, now), now],
        );
        return success;
      }
      if (cmd.action === "pin")
        await write(c, "UPDATE owner_auth SET pin_hash=? WHERE id=1", [
          await encode("pin", cmd.pin),
        ]);
      if (cmd.action === "words")
        await write(c, "UPDATE owner_auth SET word_hashes=? WHERE id=1", [
          await encodeWords(cmd.words),
        ]);
      if (cmd.action === "answer")
        await write(c, "UPDATE owner_auth SET answer_hash=? WHERE id=1", [
          await encode("question", cmd.answer),
        ]);
      await clearTicket();
      await revokeAll(c);
      return signIn(!!trusted, true, Number(a.lock_minutes));
    }),
  );
}

function ownerProof(pepper: string, kind: Channel, value: string) {
  return digest(pepper, "oscar-owner-v1:" + kind + ":" + value);
}
export async function verifyOwner(
  c: Connection,
  pepper: string,
  kind: Channel,
  value: string,
  hashes: string[],
) {
  const [state] = await rows(
    c,
    "SELECT failures,retry_ms FROM owner_limits WHERE channel=? FOR UPDATE",
    [kind],
  );
  const left = Number(state?.retry_ms ?? 0) - Date.now();
  if (left > 0) return locked(Math.ceil(left / 1000));
  let valid = false;
  for (const hash of hashes)
    if (await verifyPassword(ownerProof(pepper, kind, value), hash))
      valid = true;
  if (valid) {
    await write(c, "DELETE FROM owner_limits WHERE channel=?", [kind]);
    return;
  }
  const n = Math.min(15, Number(state?.failures ?? 0) + 1);
  const wait = waitMinutes(kind, n);
  await write(
    c,
    "INSERT INTO owner_limits(channel,failures,retry_ms) VALUES(?,?,?) ON DUPLICATE KEY UPDATE failures=?,retry_ms=?",
    [kind, n, Date.now() + wait * minute, n, Date.now() + wait * minute],
  );
  return wait ? locked(wait * 60) : failure();
}
