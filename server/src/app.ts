import type { OwnerAccess } from "./owner/routes.js";
import express from "express";
import helmet from "helmet";
import { createApi, errorHandler, type ReadinessCheck } from "./api.js";

export function createApp(
  clientDir: string,
  ready: ReadinessCheck,
  access?: OwnerAccess,
) {
  const app = express();
  app.set("env", "production");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "form-action": ["'none'"],
          "connect-src": ["'self'"],
          "base-uri": ["'none'"],
          "font-src": ["'self'"],
          "img-src": ["'self'", "data:", "blob:"],
          "worker-src": ["'self'"],
          "style-src": ["'self'"],
          "frame-ancestors": ["'none'"],
          "upgrade-insecure-requests": null,
        },
      },
    }),
  );
  app.use("/api", createApi(ready, access));
  app.use(
    express.static(clientDir, {
      setHeaders(res, path) {
        if (
          path.endsWith(".html") ||
          path.endsWith(".webmanifest") ||
          path.endsWith("/sw.js")
        )
          res.setHeader("Cache-Control", "no-store");
        if (/\/vault-kdf-[\w-]+\.js$/.test(path))
          res.setHeader(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'",
          );
      },
    }),
  );
  app.use((_req, res) => res.sendStatus(404));
  app.use(errorHandler);
  return app;
}
