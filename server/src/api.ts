import { storyLimit } from "../../shared/vault.js";
import { ownerRoutes, type OwnerAccess } from "./owner/routes.js";
import express, { type ErrorRequestHandler } from "express";
import type { Health } from "../../shared/health.js";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const status =
    error instanceof Error && "status" in error ? error.status : 500;
  if (status === 400 || status === 413 || status === 415) {
    res.status(status).json({ error: { code: "INVALID_REQUEST" } });
    return;
  }
  console.error("Unhandled request failure");
  res.status(500).json({ error: { code: "INTERNAL_ERROR" } });
};

export type ReadinessCheck = () => Promise<boolean>;

export function createApi(ready: ReadinessCheck, access?: OwnerAccess) {
  const api = express();
  api.disable("x-powered-by");
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use("/vault/albums", express.json({ limit: "2mb", inflate: false }));
  api.use("/vault", express.json({ limit: storyLimit + 1024, inflate: false }));
  api.use("/notifications", express.json({ limit: "512kb", inflate: false }));
  api.use(
    ["/annual", "/monthly"],
    express.json({ limit: "1mb", inflate: false }),
  );
  api.use(express.json({ limit: "4kb", inflate: false }));
  api.get("/health", (_req, res) => {
    res.json({ status: "ok" } satisfies Health);
  });

  api.get("/ready", async (_req, res) => {
    try {
      if (await ready()) {
        res.json({ status: "ok" } satisfies Health);
        return;
      }
    } catch {
      // Do not expose connection details, query text or database names.
    }
    res.status(503).json({ status: "unavailable" });
  });

  api.use(ownerRoutes(access));
  api.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND" } });
  });
  api.use(errorHandler);
  return api;
}
