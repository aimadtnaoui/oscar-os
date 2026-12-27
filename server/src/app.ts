import express from "express";
import helmet from "helmet";
import { createApi, errorHandler } from "./api.js";

export function createApp(clientDir: string) {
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
  app.use("/api", createApi());
  app.use(express.static(clientDir));
  app.use((_req, res) => res.sendStatus(404));
  app.use(errorHandler);
  return app;
}
