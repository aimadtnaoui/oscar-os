import express from "express";
import helmet from "helmet";
import { createApi, errorHandler, type ReadinessCheck } from "./api.js";

export function createApp(clientDir: string, ready: ReadinessCheck) {
  const app = express();
  app.set("env", "production");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "base-uri": ["'none'"],
          "font-src": ["'self'"],
          "style-src": ["'self'"],
          "frame-ancestors": ["'none'"],
          "upgrade-insecure-requests": null,
        },
      },
    }),
  );
  app.use("/api", createApi(ready));
  app.use(express.static(clientDir));
  app.use((_req, res) => res.sendStatus(404));
  app.use(errorHandler);
  return app;
}
