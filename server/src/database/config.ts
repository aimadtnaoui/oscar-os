import { isIP } from "node:net";
import type { PoolOptions } from "mysql2/promise";

// Never pass a URI to the driver: query parameters could override safety options.
export function databaseOptions(value: string | undefined): PoolOptions {
  try {
    // Check the raw path before URL normalizes dot segments to a different database.
    if (
      !value ||
      !/^mysql:\/\/[^/?#\s\\]+\/[^/?#\s\\]+(?:\?ssl=true)?$/.test(value)
    )
      throw new Error();
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const database = decodeURIComponent(url.pathname.slice(1));
    const port = Number(url.port || 3306);
    const local = ["127.0.0.1", "localhost", "::1"].includes(host);
    if (
      url.protocol !== "mysql:" ||
      !host ||
      !user ||
      !password ||
      !port ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(database) ||
      (user + password).includes("\0") ||
      (!local && isIP(host))
    )
      throw new Error();

    return {
      host,
      port,
      user,
      password,
      database,
      ...(!local || url.search
        ? {
            ssl: {
              rejectUnauthorized: true,
              verifyIdentity: true,
              minVersion: "TLSv1.2",
            },
          }
        : {}),
      charset: "utf8mb4",
      timezone: "Z",
      supportBigNumbers: true,
      bigNumberStrings: true,
      decimalNumbers: false,
      multipleStatements: false,
      allowPublicKeyRetrieval: false,
      flags: ["-LOCAL_FILES"],
      connectionLimit: 4,
      maxIdle: 2,
      idleTimeout: 60_000,
      waitForConnections: false,
      connectTimeout: 3000,
      resetOnRelease: false, // withConnection awaits reset before releasing.
    };
  } catch {
    // URL parser errors may carry the original URL in their input or cause.
    throw new Error("Invalid database configuration");
  }
}
