import { configuredDatabase } from "./database.js";
import { runMigrations } from "./migrations.js";

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--apply")) {
    throw new Error("Invalid arguments");
  }
  const apply = args[0] === "--apply";
  const database = configuredDatabase();
  let count: number;
  try {
    count = await runMigrations(database, "database/migrations", apply);
  } finally {
    await database.close();
  }
  console.log(`${apply ? "Applied" : "Pending"} migrations: ${count}`);
}

main().catch(() => {
  console.error(
    "Migration stopped. Check configuration, permissions, lock and migration history before retrying.",
  );
  process.exitCode = 1;
});
