import { randomBytes, createHash } from "node:crypto";
import type { Request } from "express";
import { grantHeader, momentsAction } from "../../../shared/moments.js";
import { pin } from "../../../shared/auth.js";
import { authPepper, digest, verifyOwner } from "../owner/auth.js";
import { hashPassword, verifyPassword } from "../owner/password.js";
import type { OwnerAccess } from "../owner/routes.js";
import { reserveLegacy } from "../owner/store.js";
import { rows, write, type Connection } from "../notifications/db.js";
import { requireVault } from "./files.js";

const lease = 120000;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function hasMoments(
  c: Connection,
  req: Request,
  key: string,
  lock = false,
) {
  const proof = req.get(grantHeader);
  if (!proof) return false;
  const [row] = await rows(
    c,
    "SELECT expires_ms FROM moments_grants WHERE grant_hash=? AND session_hash=?" +
      (lock ? " FOR UPDATE" : ""),
    [hash(proof), key],
  );
  return Number(row?.expires_ms) > Date.now();
}
export async function checkMoments(
  c: Connection,
  req: Request,
  key: string,
  lock = false,
) {
  requireVault(await hasMoments(c, req, key, lock), 403);
}
export async function gate(access: OwnerAccess, key: string, req: Request) {
  const cmd = momentsAction.parse(req.body);
  return access.database.withSession((db, c) =>
    db.transaction(
      async (
        tx,
      ): Promise<{ status: number; retry?: number; grant?: string }> => {
        const grant = hash(req.get(grantHeader) ?? "");
        if (cmd.action === "lock") {
          await write(
            c,
            "DELETE FROM moments_grants WHERE session_hash=? AND grant_hash=?",
            [key, grant],
          );
          return { status: 204 };
        }
        if (cmd.action === "renew") {
          const renewed = await write(
            c,
            "UPDATE moments_grants SET expires_ms=? WHERE session_hash=? AND grant_hash=? AND expires_ms>?",
            [Date.now() + lease, key, grant, Date.now()],
          );
          return { status: renewed.affectedRows ? 204 : 403 };
        }
        const pepper = authPepper();
        requireVault(pepper, 503);
        const [owner] = await rows(
          c,
          "SELECT pin_hash FROM owner_auth WHERE id=1 FOR UPDATE",
        );
        const [session] = await rows(
          c,
          "SELECT expires_ms FROM owner_sessions WHERE token_hash=? FOR UPDATE",
          [key],
        );
        requireVault(Number(session?.expires_ms) > Date.now(), 401);
        await write(
          c,
          "INSERT INTO moments_lock(id,failures,retry_ms) VALUES(1,0,0) ON DUPLICATE KEY UPDATE id=id",
        );
        const [state] = await rows(
          c,
          "SELECT * FROM moments_lock WHERE id=1 FOR UPDATE",
        );
        requireVault(
          state && (cmd.action === "setup") === !state.pin_hash,
          409,
        );
        const protect = (v: string) => digest(pepper, "oscar-moments-v1:" + v);
        if ("confirm" in cmd) requireVault(cmd.pin === cmd.confirm, 422);
        if (cmd.action === "open" || cmd.action === "change") {
          const left = Number(state.retry_ms) - Date.now();
          if (left > 0) return { status: 429, retry: Math.ceil(left / 1000) };
          if (
            !(await verifyPassword(
              protect(cmd.action === "open" ? cmd.pin : cmd.current),
              state.pin_hash,
            ))
          ) {
            const n = Number(state.failures) + 1,
              blocked = n >= 5;
            await write(
              c,
              "UPDATE moments_lock SET failures=?,retry_ms=? WHERE id=1",
              [blocked ? 0 : n, blocked ? Date.now() + 300000 : 0],
            );
            return blocked ? { status: 429, retry: 300 } : { status: 403 };
          }
        } else if ("current" in cmd) {
          if (owner?.pin_hash) {
            requireVault(pin.safeParse(cmd.current).success, 403);
            const error = await verifyOwner(c, pepper, "pin", cmd.current, [
              owner.pin_hash,
            ]);
            if (error)
              return error.retry
                ? { status: 429, retry: error.retry }
                : { status: 403 };
          } else {
            // Accounts still using the pre-PIN login must prove the current password.
            const retry = await reserveLegacy(tx);
            if (retry) return { status: 429, retry };
            if (!(await verifyPassword(cmd.current, access.hash)))
              return { status: 403 };
          }
        } else return { status: 400 };
        if (cmd.action !== "open") {
          const encoded = await hashPassword(protect(cmd.pin));
          await write(
            c,
            "UPDATE moments_lock SET pin_hash=?,failures=0,retry_ms=0 WHERE id=1",
            [encoded],
          );
          await write(c, "DELETE FROM moments_grants");
          return { status: 204 };
        }
        await write(
          c,
          "UPDATE moments_lock SET failures=0,retry_ms=0 WHERE id=1",
        );
        await write(c, "DELETE FROM moments_grants WHERE expires_ms<=?", [
          Date.now(),
        ]);
        const value = randomBytes(32).toString("base64url");
        await write(
          c,
          "INSERT INTO moments_grants(grant_hash,session_hash,expires_ms) VALUES(?,?,?)",
          [hash(value), key, Date.now() + lease],
        );
        return { status: 200, grant: value };
      },
    ),
  );
}
