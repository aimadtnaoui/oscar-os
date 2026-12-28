import { ownerAccess } from "./owner/routes.js";
import { readFile } from "node:fs/promises";
import { fingerprint, readMigrations } from "./database/migration-plan.js";
import {
  failureReason,
  migrateAtStartup,
  schemaReadiness,
} from "./database/migrations.js";
import { accessSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createApp } from "./app.js";
import { runtimeDatabase } from "./database/database.js";
import { readPort } from "./config.js";

const port = readPort(process.env.PORT);
const clientDir = fileURLToPath(new URL("../../client/", import.meta.url));
accessSync(join(clientDir, "index.html"));

const database = runtimeDatabase();
async function start() {
  const directory = fileURLToPath(new URL("../migrations", import.meta.url));
  const files = await readMigrations(directory);
  if (fingerprint(files) !== (await readFile(directory + ".sha256", "utf8")))
    throw new Error("Invalid migration bundle");
  let ready = database.ready;
  if ("withSession" in database) {
    await migrateAtStartup(database, files);
    ready = schemaReadiness(database, files);
  } else if (process.env.DATABASE_URL || process.env.OWNER_PASSWORD_HASH)
    throw new Error("Invalid configuration");
  const server = createApp(clientDir, ready, ownerAccess(database)).listen(
    port,
    "0.0.0.0",
    (error) => {
      if (error) throw error;
      console.log(`OSCAR OS listening on port ${port}`);
    },
  );

  function shutdown() {
    server.close(() => {
      void database.close().catch(() => {
        console.error("Database shutdown failed");
        process.exitCode = 1;
      });
    });
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

void start().catch(async (error: unknown) => {
  console.error("Startup blocked.", failureReason(error));
  process.exitCode = 1;
  await database.close().catch(() => {});
});
