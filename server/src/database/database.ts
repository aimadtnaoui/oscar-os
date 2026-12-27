import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import {
  createPool,
  type PoolConnection,
  type RowDataPacket,
} from "mysql2/promise";
import { databaseOptions } from "./config.js";

export function createDatabase(
  url: string | undefined,
  serverPublicKey?: string,
) {
  const options = databaseOptions(url);
  if (!options.ssl && serverPublicKey)
    options.serverPublicKey = serverPublicKey.replaceAll("\\n", "\n");
  const pool = createPool(options);

  async function withConnection<T>(
    work: (connection: PoolConnection) => Promise<T>,
  ) {
    const connection = await pool.getConnection();
    let result: T;
    try {
      result = await work(connection);
    } catch (error) {
      // Never return an interrupted query or partial transaction to another request.
      connection.destroy();
      throw error;
    }
    try {
      // Finish COM_RESET_CONNECTION and statement cleanup before pool.end() can run.
      await connection.reset();
      connection.release();
    } catch {
      // A cleanup failure must not invite a retry of a committed operation.
      connection.destroy();
    }
    return result;
  }

  // A transaction and all of its statements stay on one physical connection.
  function withSession<T>(
    work: (db: MySql2Database, connection: PoolConnection) => Promise<T>,
  ) {
    return withConnection(async (connection) => {
      await connection.query({
        sql: `SET SESSION autocommit = 1, SESSION time_zone = '+00:00',
          SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'STRICT_ALL_TABLES', 'NO_ENGINE_SUBSTITUTION')`,
        timeout: 2000,
      });
      return work(drizzle(connection, { logger: false }), connection);
    });
  }

  let probe: Promise<boolean> | undefined;
  function ready() {
    // Share an in-flight probe; never expose driver exceptions to the caller.
    probe ??= withConnection(async (connection) => {
      const [rows] = await connection.query<RowDataPacket[]>({
        sql: `SELECT 1 AS ok FROM information_schema.ENGINES
          WHERE ENGINE = 'InnoDB' AND SUPPORT IN ('DEFAULT','YES')
          AND TRANSACTIONS = 'YES' AND DATABASE() IS NOT NULL`,
        timeout: 2000,
      });
      return rows.length === 1;
    })
      .catch(() => false)
      .finally(() => {
        probe = undefined;
      });
    return probe;
  }

  return { withSession, ready, close: () => pool.end() };
}

export function configuredDatabase() {
  return createDatabase(
    process.env.DATABASE_URL,
    process.env.DATABASE_SERVER_PUBLIC_KEY,
  );
}

export function runtimeDatabase() {
  try {
    return configuredDatabase();
  } catch {
    console.warn(
      "Database configuration absent or invalid. Readiness unavailable.",
    );
    return { ready: async () => false, close: async () => {} };
  }
}
