import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  fingerprint,
  readMigrations,
} from "../dist/server/src/database/migration-plan.js";

// Build from tracked SQL only. Never initialize a database client during build.
const files = await readMigrations("database/migrations");
if (
  fingerprint(files.slice(0, 11)) !==
  "42a45b800592edd263f659ece03f667ddb5bf71c64780c4c018a91512415c2ba"
) {
  throw new Error(
    "The released OSCAR-04 to OSCAR-06 migration history changed",
  );
}
const output = "dist/server/migrations";
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const file of files) await writeFile(join(output, file.name), file.sql);
await writeFile("dist/server/migrations.sha256", fingerprint(files));
