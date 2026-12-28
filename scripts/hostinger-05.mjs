// Offline packaging for phpMyAdmin. Never opens a database connection.
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { argv } from "node:process";
import { readMigrations } from "../server/src/database/migration-plan.ts";

const output = argv[2];
const phase = argv[3] ?? "05";
if (!["05", "06"].includes(phase)) throw new Error("Unsupported phase");
const [base, count] = phase === "06" ? [8, 11] : [4, 8];
if (!output) throw new Error("Supply an empty output directory");
const files = (await readMigrations("database/migrations")).slice(0, count);
if (files.length !== count) throw new Error("Missing migrations");
const target = (f) => "name='" + f.name + "' AND checksum='" + f.checksum + "'";
const table = (f) => "'" + f.sql.split(" ")[2] + "'";
function verified(n) {
  const batch = files.slice(0, n);
  return `(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND TABLE_NAME IN ('oscar_migrations',${batch.map(table).join(",")}))=${n + 1}
 AND (SELECT COUNT(*) FROM oscar_migrations)=${n}
 AND (SELECT COUNT(*) FROM oscar_migrations WHERE applied_at IS NOT NULL AND (${batch.map((f) => "(" + target(f) + ")").join(" OR ")}))=${n}`;
}
const changes = files.slice(base);
const ready = `VERSION() LIKE '12.3.4-MariaDB%' AND DATABASE() IS NOT NULL AND ${verified(base)}
 AND NOT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${changes.map(table).join(",")}))
 AND EXISTS(SELECT 1 FROM information_schema.ENGINES WHERE ENGINE='InnoDB' AND SUPPORT IN ('DEFAULT','YES') AND TRANSACTIONS='YES')`;
const held = "IS_USED_LOCK(@oscar_lock)=CONNECTION_ID()";
const steps = [
  "SET SESSION autocommit=1, SESSION time_zone='+00:00', SESSION sql_mode=CONCAT_WS(',',NULLIF(@@SESSION.sql_mode,''),'STRICT_ALL_TABLES','NO_ENGINE_SUBSTITUTION')",
  "SET @oscar_lock=SHA2(CONCAT('oscar:migrate:',DATABASE()),256)",
  "SET @ok=0, @acquired=0",
  "SET @acquired=GET_LOCK(@oscar_lock,0)",
  "SET @ok=(@acquired=1 AND " + ready + ")",
];
function run(query) {
  steps.push(
    "SET @cmd=IF(@ok=1 AND " +
      held +
      ", '" +
      query.replaceAll("'", "''") +
      "', 'DO 0')",
    "PREPARE oscar_step FROM @cmd",
    "EXECUTE oscar_step",
    "DEALLOCATE PREPARE oscar_step",
  );
}
for (const f of changes) {
  run(
    "INSERT INTO oscar_migrations (name,checksum,started_at) VALUES ('" +
      f.name +
      "','" +
      f.checksum +
      "',UTC_TIMESTAMP(6))",
  );
  steps.push(
    "SET @ok=(@ok=1 AND EXISTS(SELECT 1 FROM oscar_migrations WHERE " +
      target(f) +
      " AND applied_at IS NULL))",
  );
  run(f.sql.replace(/;$/, ""));
  steps.push(
    "SET @ok=(@ok=1 AND EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=" +
      table(f) +
      " AND ENGINE='InnoDB'))",
  );
  run(
    "UPDATE oscar_migrations SET applied_at=UTC_TIMESTAMP(6) WHERE " +
      target(f) +
      " AND applied_at IS NULL",
  );
  steps.push(
    "SET @ok=(@ok=1 AND EXISTS(SELECT 1 FROM oscar_migrations WHERE " +
      target(f) +
      " AND applied_at IS NOT NULL))",
  );
}
steps.push(
  "SELECT IF(@ok=1 AND " +
    held +
    " AND " +
    verified(count) +
    ",'APPLIED','STOP') AS oscar_result",
  "SELECT RELEASE_LOCK(@oscar_lock) AS released",
);
await mkdir(output, { recursive: true });
for (const [file, sql] of [
  [
    "check-05.txt",
    "SELECT IF(" +
      ready +
      ",'READY','STOP') AS oscar_check, VERSION() AS engine_version",
  ],
  ["OSCAR-05.sql", steps.join(";\n")],
  [
    "verify-05.txt",
    "SELECT IF(" + verified(count) + ",'VERIFIED','STOP') AS oscar_check",
  ],
])
  await writeFile(join(output, file.replace("05", phase)), sql + ";\n", {
    flag: "wx",
  });
