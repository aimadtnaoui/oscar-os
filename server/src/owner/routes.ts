import { localDay } from "../../../shared/discipline.js";
import { milestones } from "../monthly/awards.js";
import { monthlyInput } from "../../../shared/monthly.js";
import { monthly } from "../monthly/store.js";
import { expireStaged, cleanRemoved } from "../vault/attachments.js";
import { hasMoments } from "../vault/moments.js";
import { searchInput } from "../../../shared/search.js";
import { search } from "../search/registry.js";
import type { RowDataPacket } from "mysql2/promise";
import { command } from "../../../shared/notifications.js";
import { act, authorized } from "../notifications/actions.js";
import { tick } from "../notifications/tick.js";
import { vaultRoutes } from "../vault/routes.js";
import { storageProbe } from "../storage-probe.js";
import { evolutionInput } from "../../../shared/evolution.js";
import { evolution } from "../evolution/store.js";
import { annual, privatePhoto } from "../annual/store.js";
import { input, Rule } from "../../../shared/annual/model.js";
import { disciplineRequest } from "../../../shared/discipline.js";
import { discipline } from "../discipline/store.js";
import { authAction } from "../../../shared/auth.js";
import { authenticate, digest, mode } from "./auth.js";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { addYear, preferences } from "../../../shared/workspace.js";
import type { createDatabase } from "../database/database.js";
import { validHash } from "./password.js";
import { lifetime, ownerStore } from "./store.js";

// Receipts belong to the requesting tab, not to a persisted snapshot.
// Keep the original response contract for clients without a timeline.
function journalResponse(req: Request, res: Response, result: object) {
  res.json(
    "receipt" in result && req.get("X-Oscar-History") !== "1"
      ? { ...result, receipt: undefined }
      : result,
  );
}

const login = z.strictObject({
  password: z.string().min(1).max(256),
  trust: z.boolean().optional(),
});
const zones = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
const currencies = new Set(Intl.supportedValuesOf("currency"));
const update = preferences.refine(
  (p) => zones.has(p.timeZone) && currencies.has(p.currency),
);

export type OwnerAccess = {
  database: ReturnType<typeof createDatabase>;
  hash: string;
  origin: string;
  clock?: () => Date;
};

export function ownerAccess(
  database:
    ReturnType<typeof createDatabase> | { ready: () => Promise<boolean> },
  origin = "https://oscaros.store",
): OwnerAccess | undefined {
  const hash = process.env.OWNER_PASSWORD_HASH;
  if (!("withSession" in database) || !validHash(hash)) return undefined;
  return { database, hash, origin };
}

function reject(res: Response, status: number, code: string) {
  res.status(status).json({ error: { code } });
}

export function ownerRoutes(access?: OwnerAccess) {
  const routes = Router();
  const store = access && ownerStore(access.database);
  const secure = access?.origin.startsWith("https://") ?? true;
  const name = secure ? "__Host-oscar" : "oscar-local";
  const options = {
    path: "/",
    secure,
    httpOnly: true,
    sameSite: "strict",
  } as const;
  // A password rotation also invalidates every existing session.
  function token(req: Request) {
    const found = req.headers.cookie
      ?.split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(name + "="))
      ?.slice(name.length + 1);
    return access && found && /^[\w-]{43}$/.test(found)
      ? digest(access.hash, found)
      : undefined;
  }

  // A device can remain subscribed across session expiry. Explicit logout
  // revokes this browser even when the original session has since expired.
  const deviceCookie = secure ? "__Host-oscar-device" : "oscar-local-device";
  function currentDevice(req: Request) {
    const value = req.headers.cookie
      ?.split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(deviceCookie + "="))
      ?.slice(deviceCookie.length + 1);
    if (!access || !value) return "";
    const [id, mac] = value.split(".");
    return id &&
      /^[a-f0-9]{64}$/.test(id) &&
      digest(access.hash, "push:" + id) === mac
      ? id
      : "";
  }
  routes.post("/internal/notifications/run", async (req, res) => {
    if (!authorized(req.get("X-Oscar-Cron")))
      return reject(res, 403, "FORBIDDEN");
    if (!access) return reject(res, 503, "UNAVAILABLE");
    const output = await tick(access);
    // Piggyback on the existing authenticated heartbeat. Cleanup failures
    // remain retryable and must not make an already-sent push look failed.
    if (root)
      try {
        await access.database.withSession((db, c) =>
          db.transaction(async () => {
            await c.execute(
              "SELECT id FROM owner_settings WHERE id=1 FOR UPDATE",
            );
            await expireStaged(c);
          }),
        );
        await cleanRemoved(
          (fn) => access.database.withSession((_, c) => fn(c)),
          root,
          true,
        );
      } catch {
        console.warn("Vault cleanup deferred");
      }
    res.json(output);
  });
  const root = process.env.STORAGE_ROOT;
  if (access) routes.use("/vault", vaultRoutes(access, token, root));
  if (access && store && root && process.env.OSCAR_STORAGE_PROBE === "1") {
    routes.use(
      "/storage-probe",
      storageProbe(root, access.origin, async (req) => {
        const key = token(req);
        return !!key && !!(await store.workspace(key));
      }),
    );
  }

  const unavailable = (res: Response) => reject(res, 503, "UNAVAILABLE");
  const invalid = (res: Response) => reject(res, 400, "INVALID_REQUEST");
  let busy = false;
  routes.use(
    [
      "/login",
      "/auth",
      "/logout",
      "/settings",
      "/years",
      "/discipline",
      "/annual",
      "/monthly",
      "/evolution",
      "/notifications",
      "/search",
    ],
    (req, res, next) => {
      if (req.method === "GET" || req.method === "HEAD") return next();
      if (!access) return unavailable(res);
      // Exact origin and a non-simple request. No CORS opt-in, even for subdomains.
      if (
        req.get("origin") !== access.origin ||
        req.get("x-oscar") !== "1" ||
        !req.is("application/json")
      )
        return reject(res, 403, "FORBIDDEN");
      next();
    },
  );

  const trustCookie = secure ? "__Host-oscar-trust" : "oscar-local-trust";
  const ticketCookie = secure ? "__Host-oscar-reset" : "oscar-local-reset";
  function identity(req: Request) {
    const proof = (cookie: string, prefix: string) => {
      const v = req.headers.cookie
        ?.split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(cookie + "="))
        ?.slice(cookie.length + 1);
      return access && v && /^[\w-]{43}$/.test(v)
        ? digest(access.hash, prefix + ":" + v)
        : "";
    };
    return {
      key: token(req) ?? "",
      trusted: proof(trustCookie, "trust"),
      ticket: proof(ticketCookie, "reset"),
      push: currentDevice(req),
      ua: req.get("user-agent") ?? "",
    };
  }
  routes.post(["/login", "/auth"], async (req, res) => {
    if (!access) return unavailable(res);
    const legacy = req.path === "/login";
    const parsed = legacy
      ? login.safeParse(req.body)
      : authAction.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const cmd =
      "action" in parsed.data
        ? parsed.data
        : { action: "login" as const, ...parsed.data };
    if (!legacy && cmd.action === "login") return invalid(res);
    const heavy = !["pulse", "pause", "lock", "devices"].includes(cmd.action);
    if (heavy && busy) {
      res.set("Retry-After", "2");
      return reject(res, 429, "BUSY");
    }
    if (heavy) busy = true;
    try {
      const result = await authenticate(access, identity(req), cmd);
      if (result.retry) res.set("Retry-After", String(result.retry));
      if (result.status >= 400)
        return reject(
          res,
          result.status,
          result.status === 429
            ? "RATE_LIMITED"
            : result.status === 503
              ? "UNAVAILABLE"
              : "INVALID_ACCESS",
        );
      if (result.session)
        res.cookie(name, result.session, { ...options, maxAge: lifetime });
      if (result.mode) res.set("X-Oscar-Access", JSON.stringify(result.mode));
      if (result.trust !== undefined) {
        if (result.trust)
          res.cookie(trustCookie, result.trust, {
            ...options,
            maxAge: 30 * lifetime,
          });
        else res.clearCookie(trustCookie, options);
      }
      if (result.ticket)
        res.cookie(ticketCookie, result.ticket, { ...options, maxAge: 300000 });
      else if (result.ticket === "" || result.session)
        res.clearCookie(ticketCookie, options);
      if (cmd.action === "reset") res.clearCookie(name, options);
      if (result.body) return res.json(result.body);
      res.status(204).end();
    } finally {
      if (heavy) busy = false;
    }
  });

  routes.post("/search", async (req, res) => {
    const key = token(req);
    if (!access || !key) return reject(res, 401, "AUTH_REQUIRED");
    const parsed = searchInput.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const hits = await access.database.withSession((db, c) =>
      db.transaction(async () => {
        const [sessions] = await c.execute<RowDataPacket[]>(
          "SELECT 1 FROM owner_sessions WHERE token_hash=? AND expires_ms>?",
          [key, Date.now()],
        );
        if (!sessions.length) return null;
        return search(
          c,
          parsed.data,
          () => res.destroyed,
          localDay(access.clock?.() ?? new Date()),
          await hasMoments(c, req, key),
        );
      }),
    );
    if (!hits) return reject(res, 401, "AUTH_REQUIRED");
    res.json(hits);
  });

  routes.post("/notifications", async (req, res) => {
    const key = token(req);
    if (!access || !key) return reject(res, 401, "AUTH_REQUIRED");
    const parsed = command.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const current = currentDevice(req);
    const result = await act(access, key, current, parsed.data);
    if (typeof result === "number")
      return reject(res, result, "NOTIFICATION_REQUEST_FAILED");
    if ("registered" in result && result.registered) {
      const id = result.registered;
      res.cookie(deviceCookie, id + "." + digest(access.hash, "push:" + id), {
        ...options,
        maxAge: 365 * 86400000,
      });
    }
    if (parsed.data.action === "revoke" && current === parsed.data.device)
      res.clearCookie(deviceCookie, options);
    res.json(result);
  });
  routes.post("/logout", async (req, res) => {
    const key = token(req);
    if (store)
      await store.revoke(key ?? "", currentDevice(req), identity(req).trusted);
    res.clearCookie(trustCookie, options).clearCookie(ticketCookie, options);
    res.clearCookie(deviceCookie, options);
    res.clearCookie(name, options).status(204).end();
  });

  routes.get("/session", async (req, res) => {
    const key = token(req);
    const current = key && store ? await store.workspace(key) : null;
    if (access)
      res.set(
        "X-Oscar-Access",
        JSON.stringify(await mode(access, identity(req))),
      );
    res.json(current);
  });

  routes.post("/discipline", async (req, res) => {
    const key = token(req);
    if (!key || !access) return reject(res, 401, "AUTH_REQUIRED");
    const parsed = disciplineRequest.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const result = await discipline(
      access.database,
      key,
      parsed.data,
      access.clock,
    );
    if (typeof result === "string")
      return reject(
        res,
        result === "AUTH_REQUIRED" ? 401 : result === "INVALID" ? 400 : 409,
        result,
      );
    journalResponse(req, res, result);
  });

  routes.post(["/evolution/records", "/annual/awards"], async (req, res) => {
    const key = token(req);
    if (!key || !access) return reject(res, 401, "AUTH_REQUIRED");
    const result = await milestones(access, key, req.path === "/annual/awards");
    if (!result) return reject(res, 401, "AUTH_REQUIRED");
    res.json(result);
  });
  routes.post("/evolution", async (req, res) => {
    const key = token(req);
    if (!key || !access) return reject(res, 401, "AUTH_REQUIRED");
    const parsed = evolutionInput.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const result = await evolution(access, key, parsed.data);
    if (typeof result === "string")
      return reject(res, result === "auth" ? 401 : 409, result);
    res.json(result);
  });

  routes.post("/monthly", async (req, res) => {
    const key = token(req);
    if (!key || !access) return reject(res, 401, "AUTH_REQUIRED");
    const parsed = monthlyInput.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    try {
      const result = await monthly(access, key, parsed.data);
      if (result === "auth") return reject(res, 401, "AUTH_REQUIRED");
      if (result === "conflict") return reject(res, 409, result);
      journalResponse(req, res, result);
    } catch (error) {
      if (error instanceof Rule) {
        res.status(422).json({ message: error.message });
        return;
      }
      throw error;
    }
  });
  routes.post("/annual", async (req, res) => {
    const key = token(req);
    if (!key || !access) return reject(res, 401, "AUTH_REQUIRED");
    const parsed = input.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    try {
      const result = await annual(access, key, parsed.data);
      if (result === "auth") return reject(res, 401, "AUTH_REQUIRED");
      if (result === "year" || result === "stale")
        return reject(res, 409, result);
      journalResponse(req, res, result);
    } catch (error) {
      if (error instanceof Rule) {
        res.status(422).json({ message: error.message });
        return;
      }
      throw error;
    }
  });
  routes.get("/annual/image/:id", async (req, res) => {
    const key = token(req);
    if (!key || !access) return reject(res, 401, "AUTH_REQUIRED");
    const photo = z.uuidv4().safeParse(req.params.id);
    if (!photo.success) return invalid(res);
    const bytes = await privatePhoto(access, key, photo.data);
    if (!bytes) return reject(res, 404, "NOT_FOUND");
    res
      .set({
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      })
      .send(bytes);
  });
  routes.put("/settings", save);
  routes.post("/years", save);
  async function save(req: Request, res: Response) {
    const key = token(req);
    if (!key || !store) return reject(res, 401, "AUTH_REQUIRED");
    const change = (req.method === "PUT" ? update : addYear).safeParse(
      req.body,
    );
    if (!change.success) return invalid(res);
    const result = await store.workspace(key, change.data);
    if (!result) return reject(res, 401, "AUTH_REQUIRED");
    if (result === "conflict") return reject(res, 409, "STALE_SETTINGS");
    if (result === "invalid") return invalid(res);
    res.json(result);
  }
  return routes;
}
