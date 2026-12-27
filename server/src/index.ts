import { ownerAccess } from "./owner/routes.js";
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
const server = createApp(
  clientDir,
  database.ready,
  ownerAccess(database),
).listen(port, "0.0.0.0", (error) => {
  if (error) throw error;
  console.log(`OSCAR OS listening on port ${port}`);
});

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
