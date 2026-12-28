import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { createPool, type PoolConnection } from "mysql2/promise";
import { assertEngine } from "./migration-schema.js";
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

  function readiness(verify?: (connection: PoolConnection) => Promise<void>) {
    let probe: Promise<boolean> | undefined;
    return function ready() {
      // Coalesce concurrent probes without caching stale success.
      probe ??= withConnection(async (connection) => {
        await assertEngine(connection);
        await verify?.(connection);
        return true;
      })
        .catch(() => false)
        .finally(() => {
          probe = undefined;
        });
      return probe;
    };
  }

  return {
    withSession,
    ready: readiness(),
    readiness,
    close: () => pool.end(),
  };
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
