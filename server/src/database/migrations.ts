import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from "mysql2/promise";
import type { createDatabase } from "./database.js";
import {
  journalSql,
  readMigrations,
  type Migration,
} from "./migration-plan.js";
import {
  assertEngine,
  history,
  historyError,
  inspectSchema,
  verifyCurrent,
} from "./migration-schema.js";

export { readMigrations };
type Database = ReturnType<typeof createDatabase>;
type Approval = {
  action: "approve" | "recover";
  name: string;
  checksum: string;
  restoredBackup: string;
};
const lock = "SHA2(CONCAT('oscar:migrate:', DATABASE()), 256)";

export function approvalFrom(args: string[]): Approval {
  const [action, name, checksum, backup] = args;
  if (
    args.length !== 4 ||
    (action !== "--approve" && action !== "--recover") ||
    !name ||
    !checksum ||
    !/^[a-f0-9]{64}$/.test(checksum) ||
    !backup ||
    !/^--restored-backup=[A-Za-z0-9_-]{1,80}$/.test(backup)
  )
    throw new Error("Invalid approval");
  return {
    action: action === "--approve" ? "approve" : "recover",
    name,
    checksum,
    restoredBackup: backup.slice("--restored-backup=".length),
  };
}

async function ddl(c: PoolConnection, sql: string) {
  const [result] = await c.query<ResultSetHeader>({ sql, timeout: 15000 });
  if (result.warningStatus) throw new Error("Migration warning needs review");
}

async function exists(c: PoolConnection, { change }: Migration) {
  const [rows] = await c.execute<RowDataPacket[]>(
    "field" in change
      ? "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?"
      : "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
    "field" in change ? [change.name, change.field.name] : [change.name],
  );
  return rows.length > 0;
}

async function apply(
  c: PoolConnection,
  files: Migration[],
  approval?: Approval,
) {
  const state = await history(c, files);
  const pending = files.slice(state.count);
  const next = pending[0];
  const recovering = approval?.action === "recover";
  if (state.interrupted !== recovering) historyError();
  // Validate the entire automatic batch before the first write. An operator
  // can authorize only the next file, never a flag that lifts all restrictions.
  if (approval) {
    if (
      !next ||
      next.name !== approval.name ||
      next.checksum !== approval.checksum ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(approval.restoredBackup)
    )
      throw new Error("Invalid approval");
  } else if (pending.some((f) => f.manual))
    throw new Error("Migration requires approval");
  const alreadyCreated = recovering && !!next && (await exists(c, next));
  const prefix = files.slice(0, state.count + Number(alreadyCreated));
  await inspectSchema(c, prefix, !state.exists);
  if (!next) return 0;
  if (!state.exists) {
    await ddl(c, journalSql);
    await inspectSchema(c, []);
  }
  const batch = approval ? [next] : pending;
  for (const [offset, file] of batch.entries()) {
    // DDL commits implicitly. A durable unfinished entry must precede it.
    if (!recovering) {
      const [started] = await c.execute<ResultSetHeader>(
        `INSERT INTO oscar_migrations (name, checksum, started_at)
          SELECT ?, ?, UTC_TIMESTAMP(6) WHERE IS_USED_LOCK(${lock})=CONNECTION_ID()`,
        [file.name, file.checksum],
      );
      if (started.affectedRows !== 1) historyError();
    }
    if (!alreadyCreated) await ddl(c, file.sql);
    const completed = files.slice(0, state.count + offset + 1);
    await inspectSchema(c, completed);
    const [result] = await c.execute<ResultSetHeader>(
      `UPDATE oscar_migrations SET applied_at = UTC_TIMESTAMP(6)
       WHERE name = ? AND checksum = ? AND applied_at IS NULL
       AND started_at <= UTC_TIMESTAMP(6) AND IS_USED_LOCK(${lock})=CONNECTION_ID()`,
      [file.name, file.checksum],
    );
    if (result.affectedRows !== 1) historyError();
  }
  await verifyCurrent(c, files.slice(0, state.count + batch.length));
  return batch.length;
}

async function locked(
  db: Database,
  files: Migration[],
  wait: 0 | 5,
  approval?: Approval,
) {
  // One physical connection, never an application transaction. On connection
  // loss the server releases the advisory lock, not the durable started row.
  return db.withSession(async (_, c) => {
    const [rows] = await c.query<RowDataPacket[]>({
      sql: `SELECT GET_LOCK(${lock}, ${wait}) AS acquired`,
      timeout: 7000,
    });
    if (Number(rows[0]?.acquired) !== 1)
      throw new Error("Migration lock unavailable");
    // withSession destroys the connection (and releases the lock) on any failure.
    await c.query(
      "SET SESSION lock_wait_timeout=5, SESSION innodb_lock_wait_timeout=5",
    );
    await assertEngine(c);
    const count = await apply(c, files, approval);
    const [release] = await c.query<RowDataPacket[]>({
      sql: `SELECT RELEASE_LOCK(${lock}) AS released`,
      timeout: 2000,
    });
    if (Number(release[0]?.released) !== 1)
      throw new Error("Migration lock release failed");
    return count;
  });
}

export function migrateAtStartup(db: Database, files: Migration[]) {
  return locked(db, files, 5);
}

export function schemaReadiness(db: Database, files: Migration[]) {
  return db.readiness((c) => verifyCurrent(c, files));
}

export async function runMigrations(
  db: Database,
  directory: string,
  mode: boolean | Approval = false,
) {
  const files = await readMigrations(directory);
  if (mode) return locked(db, files, 0, mode === true ? undefined : mode);
  return db.withSession(async (_, c) => {
    await assertEngine(c);
    const state = await history(c, files);
    if (state.interrupted) historyError();
    await inspectSchema(c, files.slice(0, state.count), !state.exists);
    return files.length - state.count;
  });
}

// Only constant messages may reach a deployment log. A driver error can
// contain SQL, credentials or object names, even if thrown during connection.
export function failureReason(error: unknown) {
  const safe = [
    "Migration lock unavailable",
    "Migration lock release failed",
    "Migration requires approval",
    "Invalid approval",
    "Migration history needs review",
    "Incompatible migration schema",
    "Migration warning needs review",
    "Missing migrations",
    "Invalid migration sequence",
    "Unsupported migration",
    "Invalid migration bundle",
    "Invalid configuration",
  ];
  return error instanceof Error && safe.includes(error.message)
    ? error.message
    : "Check database access, migration files and permissions";
}
