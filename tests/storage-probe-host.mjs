// Copied into the disposable release directory by storage-probe.spec.ts.
// Run a separate process so neither Chromium nor the test runner affects RSS.
import { createServer } from "node:http";
import process from "node:process";
import { createApp } from "./server/src/app.js";
import { configuredDatabase } from "./server/src/database/database.js";
import { ownerAccess } from "./server/src/owner/routes.js";

const db = configuredDatabase();
const server = createServer().listen(0, "127.0.0.1", () => {
  const origin = "http://127.0.0.1:" + server.address().port;
  server.on("request", createApp("client", db.ready, ownerAccess(db, origin)));
  process.send(origin);
});
process.on("disconnect", async () => {
  server.closeAllConnections();
  await server[Symbol.asyncDispose]();
  await db.close();
});
