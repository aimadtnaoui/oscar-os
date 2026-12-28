import { configuredDatabase } from "./database.js";
import {
  failureReason,
  approvalFrom,
  readMigrations,
  runMigrations,
} from "./migrations.js";

async function main() {
  const args = process.argv.slice(2);
  const mode = !args.length
    ? false
    : args.length === 1 && args[0] === "--apply"
      ? true
      : approvalFrom(args);
  const directory = "database/migrations";
  const database = configuredDatabase();
  try {
    const count = await runMigrations(database, directory, mode);
    console.log(`${mode ? "Applied" : "Pending"} migrations: ${count}`);
    if (!mode && count) {
      const pending = (await readMigrations(directory)).slice(-count);
      for (const f of pending)
        console.log(f.name, f.manual ? "manual" : "automatic", f.checksum);
    }
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error("Migration stopped.", failureReason(error));
  process.exitCode = 1;
});
