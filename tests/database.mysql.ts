import { spawnSync } from "node:child_process";
import { engines, isolatedDatabase } from "./isolated";
import { checkOwner } from "./owner-checks";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { bigint, int, mysqlTable } from "drizzle-orm/mysql-core";
import type { RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../server/src/app";
import { centimes } from "../server/src/centimes";
import { inspectSchema } from "../server/src/database/migration-schema";
import { createDatabase } from "../server/src/database/database";
import {
  migrateAtStartup,
  approvalFrom,
  schemaReadiness,
  readMigrations,
  runMigrations,
} from "../server/src/database/migrations";

const samples = mysqlTable("test_samples", {
  id: int().primaryKey(),
  requestId: int("request_id").notNull(),
  value: bigint({ mode: "bigint" }).notNull(),
});
const schema = `CREATE TABLE test_samples (
  id INT PRIMARY KEY,
  request_id INT NOT NULL UNIQUE CHECK (request_id > 0),
  value BIGINT NOT NULL
) ENGINE=InnoDB`;
describe.each(engines)("InnoDB $version", ({ version, image }) => {
  const maria = image.startsWith("mariadb:");
  let isolated: Awaited<ReturnType<typeof isolatedDatabase>>;
  let db: ReturnType<typeof createDatabase>;
  let directory: string;
  let base: number;
  const filename = (offset: number, part: string) =>
    String(base + offset).padStart(4, "0") + "_" + part + ".sql";

  beforeAll(async () => {
    isolated = await isolatedDatabase(image);
    db = isolated.db;
    const migrations = await readMigrations("database/migrations");
    base = migrations.length;
    directory = await mkdtemp(join(tmpdir(), "oscar-mysql-"));
    for (const file of migrations)
      await writeFile(join(directory, file.name), file.sql);
    await writeFile(join(directory, filename(1, "samples")), schema);
    await writeFile(
      join(directory, filename(2, "links")),
      `CREATE TABLE test_links (
    sample_id INT NOT NULL, FOREIGN KEY (sample_id) REFERENCES test_samples(id)
  ) ENGINE=InnoDB`,
    );
    expect(await runMigrations(db, directory)).toBe(base + 2);
    await db.withSession(async (_, connection) => {
      const [tables] = await connection.query("SHOW TABLES");
      expect(tables).toEqual([]);
    });
    // A new database becomes an existing installation. The second startup
    // must not even rewrite a timestamp in its historical prefix.
    expect(await schemaReadiness(db, migrations)()).toBe(false);
    expect(await isolated.bootstrap()).toBe(base);
    const snapshot = () =>
      db.withSession(
        async (_, c) =>
          (
            await c.query(
              "SELECT name, checksum, CAST(started_at AS CHAR), CAST(applied_at AS CHAR) FROM oscar_migrations ORDER BY name LIMIT " +
                base,
            )
          )[0],
      );
    const original = await snapshot();
    expect(await migrateAtStartup(db, migrations)).toBe(0);
    const upgrade = await readMigrations(directory);
    const instances = await Promise.all([
      migrateAtStartup(db, upgrade),
      migrateAtStartup(db, upgrade),
    ]);
    expect(instances.sort()).toEqual([0, 2]);
    expect(await snapshot()).toEqual(original);
    expect(await schemaReadiness(db, migrations)()).toBe(false);
  });

  afterAll(async () => {
    await isolated?.close();
  });

  it("protects owner sessions and persists concurrent workspace changes", async () => {
    await checkOwner(isolated);
  }, 30000);

  it("clears session state before reusing a pooled connection", async () => {
    const pool = createDatabase(isolated.url, isolated.serverKey);
    try {
      const id = await pool.withSession(async (_, connection) => {
        await connection.execute("SET @private_value = ?", [7]);
        return connection.threadId;
      });
      await pool.withSession(async (_, connection) => {
        expect(connection.threadId).toBe(id);
        const [rows] = await connection.execute(
          "SELECT @private_value AS previous_value",
        );
        expect(rows).toEqual([{ previous_value: null }]);
      });
    } finally {
      await pool.close();
    }
  });

  it("confirms server version, UTC, strict mode and InnoDB on a pooled session", async () => {
    await db.withSession(async (_, c) => {
      const [rows] = await c.query<
        RowDataPacket[]
      >(`SELECT VERSION() AS version,
      @@session.time_zone AS zone, @@session.sql_mode AS modes, ENGINE AS engine
      FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='test_samples'`);
      expect(rows[0]).toMatchObject({
        version: expect.stringContaining(
          version + (version.split(".").length === 3 ? "-" : "."),
        ),
        zone: "+00:00",
        modes: expect.stringContaining("STRICT_ALL_TABLES"),
        engine: "InnoDB",
      });
      expect(rows[0]?.version.includes("MariaDB")).toBe(maria);
      console.info("Test engine", rows[0]?.version);
    });
  });

  it("reports actual readiness without exposing connection metadata", async () => {
    // Observe SQL verbs only, never parameters or credentials.
    const verbs: string[] = [];
    const channels = [
      channel("tracing:mysql2:query:start"),
      channel("tracing:mysql2:execute:start"),
    ];
    const capture = (event: unknown) => {
      const { query } = event as { query: string };
      verbs.push(query.trim().split(/\s+/)[0] ?? "");
    };
    for (const ch of channels) ch.subscribe(capture);
    const server = createApp(
      "client/public",
      schemaReadiness(db, await readMigrations(directory)),
    ).listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test port");
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/ready`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "ok" });
      expect(new Set(verbs)).toEqual(new Set(["SELECT"]));
    } finally {
      for (const ch of channels) ch.unsubscribe(capture);
      await server[Symbol.asyncDispose]();
    }
  });

  it("persists exact signed BIGINTs across a new pool and migration replay", async () => {
    const values = [
      "-9223372036854775808",
      "-9007199254740993",
      "0",
      "9007199254740993",
      "9223372036854775807",
    ];
    const writer = createDatabase(isolated.url, isolated.serverKey);
    try {
      await writer.withSession((orm) =>
        orm.transaction(async (tx) => {
          await tx.insert(samples).values(
            values.map((value, i) => ({
              id: i + 1,
              requestId: i + 1,
              value: centimes.parse(value),
            })),
          );
        }),
      );
    } finally {
      await writer.close();
    }
    const reader = createDatabase(isolated.url, isolated.serverKey);
    try {
      expect(await runMigrations(reader, directory, true)).toBe(0);
      await reader.withSession(async (orm, connection) => {
        const [raw] = await connection.execute<RowDataPacket[]>(
          "SELECT value FROM test_samples WHERE id BETWEEN 1 AND 5 ORDER BY id",
        );
        expect(raw.map((row) => row.value)).toEqual(values);
        const rows = await orm.select().from(samples).orderBy(samples.id);
        expect(
          rows.filter((row) => row.id <= 5).map((row) => row.value),
        ).toEqual(values.map(BigInt));
      });
    } finally {
      await reader.close();
    }
  });

  it("commits just one of two concurrent writes with the same request identifier", async () => {
    const results = await Promise.allSettled(
      [10, 11].map((id) =>
        db.withSession((orm) =>
          orm
            .insert(samples)
            .values({ id, requestId: 10, value: 42n })
            .execute(),
        ),
      ),
    );
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected")?.reason,
    ).toMatchObject({ cause: { code: "ER_DUP_ENTRY" } });
    const rows = await db.withSession((orm) =>
      orm.select().from(samples).where(eq(samples.requestId, 10)).execute(),
    );
    expect(rows).toHaveLength(1);
  });

  it("rolls back earlier writes when a later constraint fails", async () => {
    await db.withSession(async (orm) => {
      await expect(
        orm.transaction(async (tx) => {
          await tx
            .insert(samples)
            .values({ id: 20, requestId: 20, value: 123n });
          await tx
            .insert(samples)
            .values({ id: 21, requestId: 20, value: 456n });
        }),
      ).rejects.toMatchObject({ cause: { code: "ER_DUP_ENTRY" } });
      expect(
        await orm.select().from(samples).where(eq(samples.requestId, 20)),
      ).toEqual([]);
    });
  });

  it("enforces foreign keys, CHECK, nullability and integer range", async () => {
    await db.withSession(async (_, c) => {
      await expect(
        c.execute("INSERT INTO test_links VALUES (999)"),
      ).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(
        c.execute("INSERT INTO test_samples VALUES (30,-1,10)"),
      ).rejects.toMatchObject({ errno: maria ? 4025 : 3819 });
      await expect(
        c.execute("INSERT INTO test_samples VALUES (31,31,NULL)"),
      ).rejects.toMatchObject({ code: "ER_BAD_NULL_ERROR" });
      await expect(
        c.execute("INSERT INTO test_samples VALUES (32,32,?)", [
          "9223372036854775808",
        ]),
      ).rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
    });
  });

  it("refuses concurrent migration writers on different connections", async () => {
    await db.withSession(async (_, owner) => {
      await owner.query(
        "SELECT GET_LOCK(SHA2(CONCAT('oscar:migrate:', DATABASE()), 256), 0)",
      );
      try {
        await expect(runMigrations(db, directory, true)).rejects.toThrow(
          "lock unavailable",
        );
      } finally {
        await owner.query(
          "SELECT RELEASE_LOCK(SHA2(CONCAT('oscar:migrate:', DATABASE()), 256))",
        );
      }
    });
  });

  it.runIf(version === "12.3.4")(
    "rejects an incompatible startup before listening without leaking secrets",
    () => {
      // The built release does not know the test-only migrations in this database.
      const child = spawnSync(process.execPath, ["dist/server/src/index.js"], {
        env: { DATABASE_URL: isolated.url, NODE_ENV: "production" },
        timeout: 10000,
        encoding: "utf8",
      });
      expect(child.status).toBe(1);
      expect(child.stdout).toBe("");
      expect(child.stderr.trim()).toBe(
        "Startup blocked. Migration history needs review",
      );
    },
  );

  it("detects a changed CHECK predicate even when constraint counts still match", async () => {
    const file = join(directory, filename(1, "samples"));
    try {
      await writeFile(
        file,
        schema.replace("request_id > 0", "request_id >= 0"),
      );
      const altered = await readMigrations(directory);
      await expect(
        db.withSession((_, c) => inspectSchema(c, altered)),
      ).rejects.toThrow("schema");
    } finally {
      await writeFile(file, schema);
    }
  });

  it("rejects edits to applied migrations", async () => {
    const copy = await mkdtemp(join(tmpdir(), "oscar-drift-"));
    await writeFile(
      join(copy, "0001_samples.sql"),
      schema.replace("value BIGINT", "amount BIGINT"),
    );
    await expect(runMigrations(db, copy, true)).rejects.toThrow("history");
  });

  it("rejects a changed checksum under the original name and detects live drift", async () => {
    const file = join(directory, filename(1, "samples"));
    const plan = await readMigrations(directory);
    const ready = schemaReadiness(db, plan);
    await writeFile(file, schema.replace("value BIGINT", "value INT"));
    try {
      await expect(runMigrations(db, directory, true)).rejects.toThrow(
        "history",
      );
      expect(await schemaReadiness(db, await readMigrations(directory))()).toBe(
        false,
      );
    } finally {
      await writeFile(file, schema);
    }
    await db.withSession(async (_, c) => {
      await c.query("ALTER TABLE test_samples MODIFY value BIGINT NULL");
      try {
        expect(await ready()).toBe(false);
        await expect(migrateAtStartup(db, plan)).rejects.toThrow("schema");
      } finally {
        await c.query("ALTER TABLE test_samples MODIFY value BIGINT NOT NULL");
      }
    });
    expect(await ready()).toBe(true);
  });

  it("blocks an interrupted DDL, recovers without replay and preserves new records", async () => {
    const name = filename(3, "interrupted");
    const sql =
      "CREATE TABLE test_interrupted (id INT PRIMARY KEY) ENGINE=InnoDB";
    await writeFile(join(directory, name), sql);
    const file = (await readMigrations(directory)).at(-1);
    if (!file || file.name !== name)
      throw new Error("Missing migration fixture");

    // Reproduce a stop between DDL and the journal UPDATE. ROLLBACK cannot undo the DDL.
    await db.withSession(async (_, c) => {
      await c.beginTransaction();
      await c.execute(
        "INSERT INTO oscar_migrations (name, checksum, started_at) VALUES (?, ?, UTC_TIMESTAMP(6))",
        [name, file.checksum],
      );
      await c.query(sql);
      await c.rollback();
    });
    await db.withSession(async (_, c) => {
      const [rows] = await c.query("SELECT id FROM test_interrupted");
      expect(rows).toEqual([]);
      const [history] = await c.execute(
        "SELECT applied_at FROM oscar_migrations WHERE name = ?",
        [name],
      );
      expect(history).toEqual([{ applied_at: null }]);
    });
    await expect(runMigrations(db, directory)).rejects.toThrow("history");
    await expect(runMigrations(db, directory, true)).rejects.toThrow("history");
    const plan = await readMigrations(directory);
    const ready = schemaReadiness(db, plan);
    expect(await ready()).toBe(false);
    await db.withSession(async (_, c) => {
      await c.query("INSERT INTO test_interrupted VALUES (42)");
    });
    const approval = approvalFrom([
      "--recover",
      name,
      file.checksum,
      "--restored-backup=test",
    ]);
    await expect(
      runMigrations(db, directory, { ...approval, checksum: "0".repeat(64) }),
    ).rejects.toThrow("approval");
    expect(await runMigrations(db, directory, approval)).toBe(1);
    expect(await ready()).toBe(true);
    expect(await migrateAtStartup(db, plan)).toBe(0);
    await db.withSession(async (_, c) => {
      expect((await c.query("SELECT id FROM test_interrupted"))[0]).toEqual([
        { id: 42 },
      ]);
    });
  });

  it("recovers a stop before DDL only after explicit approval", async () => {
    const number = (await readMigrations(directory)).length - base + 1;
    const name = filename(number, "before_ddl");
    await writeFile(
      join(directory, name),
      "CREATE TABLE test_before_ddl (id INT PRIMARY KEY) ENGINE=InnoDB",
    );
    const plan = await readMigrations(directory);
    const file = plan.at(-1)!;
    await db.withSession(async (_, c) => {
      await c.execute(
        "INSERT INTO oscar_migrations (name,checksum,started_at) VALUES (?,?,UTC_TIMESTAMP(6))",
        [name, file.checksum],
      );
    });
    await expect(migrateAtStartup(db, plan)).rejects.toThrow("history");
    const approval = approvalFrom([
      "--recover",
      name,
      file.checksum,
      "--restored-backup=test",
    ]);
    expect(await runMigrations(db, directory, approval)).toBe(1);
    expect(await schemaReadiness(db, plan)()).toBe(true);
    await expect(runMigrations(db, directory, approval)).rejects.toThrow(
      "history",
    );
  });

  it("requires approval and a restore reference, then fails closed on an unsuccessful DDL", async () => {
    const number = (await readMigrations(directory)).length - base + 1;
    const name = filename(number, "add_note.manual");
    await writeFile(
      join(directory, name),
      "ALTER TABLE test_samples ADD COLUMN note VARCHAR(80) NULL;",
    );
    const plan = await readMigrations(directory);
    const file = plan.at(-1)!;
    const ready = schemaReadiness(db, plan);
    await expect(migrateAtStartup(db, plan)).rejects.toThrow("approval");
    await expect(runMigrations(db, directory, true)).rejects.toThrow(
      "approval",
    );
    expect(await ready()).toBe(false);
    expect(await runMigrations(db, directory)).toBe(1);
    const approval = approvalFrom([
      "--approve",
      name,
      file.checksum,
      "--restored-backup=test",
    ]);
    await expect(
      runMigrations(db, directory, { ...approval, restoredBackup: "" }),
    ).rejects.toThrow("approval");
    expect(await runMigrations(db, directory, approval)).toBe(1);
    expect(await ready()).toBe(true);
    const bad = filename(number + 1, "broken");
    await writeFile(
      join(directory, bad),
      "CREATE TABLE test_broken (id INT PRIMARY KEY, FOREIGN KEY (id) REFERENCES test_missing(id)) ENGINE=InnoDB;",
    );
    const broken = await readMigrations(directory);
    await expect(migrateAtStartup(db, broken)).rejects.toThrow();
    await expect(migrateAtStartup(db, broken)).rejects.toThrow("history");
    expect(await schemaReadiness(db, broken)()).toBe(false);
    await db.withSession(async (_, c) => {
      expect(
        (
          await c.execute(
            "SELECT applied_at FROM oscar_migrations WHERE name=?",
            [bad],
          )
        )[0],
      ).toEqual([{ applied_at: null }]);
    });
  });
});
