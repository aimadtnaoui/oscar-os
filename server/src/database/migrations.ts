import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from "mysql2/promise";
import type { createDatabase } from "./database.js";

export async function readMigrations(directory: string) {
  const files = (await readdir(directory))
    .filter((name) => name !== "README.md")
    .sort();
  return Promise.all(
    files.map(async (name, i) => {
      if (
        !/^\d{4}_[a-z0-9_]+\.sql$/.test(name) ||
        Number(name.slice(0, 4)) !== i + 1 ||
        name.length > 128
      ) {
        throw new Error("Invalid migration sequence");
      }
      const sql = (await readFile(join(directory, name), "utf8"))
        .replaceAll("\r\n", "\n")
        .trim();
      // Phase 03 permits one additive table definition per reviewed file.
      if (
        !/^CREATE TABLE [a-z_][a-z0-9_]*\s*\([^;]+\)\s*ENGINE\s*=\s*InnoDB\s*;?$/i.test(
          sql,
        ) ||
        /\/\*|--|#/.test(sql)
      )
        throw new Error("Unsupported migration");
      return {
        name,
        sql,
        checksum: createHash("sha256").update(sql).digest("hex"),
      };
    }),
  );
}

type Migrations = Awaited<ReturnType<typeof readMigrations>>;

async function pending(connection: PoolConnection, files: Migrations) {
  const [tables] = await connection.query<RowDataPacket[]>(
    "SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'oscar_migrations'",
  );
  if (!tables.length) return files;
  if (tables.length !== 1 || tables[0]?.engine !== "InnoDB") {
    throw new Error("Unexpected migration journal engine");
  }
  const [history] = await connection.query<RowDataPacket[]>(
    "SELECT name, checksum, applied_at FROM oscar_migrations ORDER BY name",
  );
  for (const [index, row] of history.entries()) {
    const file = files[index];
    if (
      !file ||
      file.name !== row.name ||
      file.checksum !== row.checksum ||
      !row.applied_at
    ) {
      throw new Error("Migration history needs review");
    }
  }
  return files.slice(history.length);
}

const lock = "SHA2(CONCAT('oscar:migrate:', DATABASE()), 256)";

export async function runMigrations(
  database: ReturnType<typeof createDatabase>,
  directory: string,
  apply = false,
) {
  const files = await readMigrations(directory);
  // MySQL DDL commits active work. Never take the caller's transaction connection.
  return database.withSession(async (_, connection) => {
    if (!apply) return (await pending(connection, files)).length;
    return applyPending(connection, files);
  });
}

async function applyPending(connection: PoolConnection, files: Migrations) {
  const [locks] = await connection.query<RowDataPacket[]>(
    `SELECT GET_LOCK(${lock}, 0) AS acquired`,
  );
  if (String(locks[0]?.acquired) !== "1")
    throw new Error("Migration lock unavailable");
  try {
    const changes = await pending(connection, files);
    if (changes.length === 0) return 0;
    await connection.query(`CREATE TABLE IF NOT EXISTS oscar_migrations (
      name VARCHAR(128) CHARACTER SET ascii PRIMARY KEY,
      checksum CHAR(64) CHARACTER SET ascii NOT NULL,
      started_at DATETIME(6) NOT NULL,
      applied_at DATETIME(6) NULL
    ) ENGINE=InnoDB`);
    for (const file of changes) {
      // MySQL DDL implicitly commits. An interrupted entry must block automatic retry.
      await connection.execute(
        "INSERT INTO oscar_migrations (name, checksum, started_at) VALUES (?, ?, UTC_TIMESTAMP(6))",
        [file.name, file.checksum],
      );
      await connection.query(file.sql);
      const [result] = await connection.execute<ResultSetHeader>(
        "UPDATE oscar_migrations SET applied_at = UTC_TIMESTAMP(6) WHERE name = ? AND checksum = ? AND applied_at IS NULL",
        [file.name, file.checksum],
      );
      if (result.affectedRows !== 1)
        throw new Error("Migration history needs review");
    }
    return changes.length;
  } finally {
    await connection.query(`SELECT RELEASE_LOCK(${lock})`);
  }
}
