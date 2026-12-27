import { configuredDatabase } from "./database.js";
import { runMigrations } from "./migrations.js";

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--apply")) {
    throw new Error("Invalid arguments");
  }
  const apply = args[0] === "--apply";
  const database = configuredDatabase();
  try {
    const count = await database.withSession((_, connection) =>
      runMigrations(connection, "database/migrations", apply),
    );
    console.log(`${apply ? "Applied" : "Pending"} migrations: ${count}`);
  } finally {
    await database.close();
  }
}

main().catch(() => {
  console.error(
    "Migration stopped. Check configuration, permissions, lock and migration history before retrying.",
  );
  process.exitCode = 1;
});
