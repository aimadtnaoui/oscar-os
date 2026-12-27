import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { bigint, int, mysqlTable } from "drizzle-orm/mysql-core";
import type { RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../server/src/app";
import { centimes } from "../server/src/centimes";
import { createDatabase } from "../server/src/database/database";
import { runMigrations } from "../server/src/database/migrations";

// Never consume DATABASE_URL. All test data lives on a fresh tmpfs volume.
const image =
  "mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea";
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
let container: string;
let url: string;
let serverKey: string;
let db: ReturnType<typeof createDatabase>;
let directory: string;

beforeAll(async () => {
  const password = randomBytes(24).toString("hex");
  container = execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "-d",
      "--tmpfs",
      "/var/lib/mysql:rw",
      "-p",
      "127.0.0.1::3306",
      "-e",
      "MYSQL_DATABASE=oscar_test",
      "-e",
      "MYSQL_USER=oscar_test",
      "-e",
      "MYSQL_PASSWORD",
      "-e",
      "MYSQL_ROOT_PASSWORD",
      image,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        MYSQL_PASSWORD: password,
        MYSQL_ROOT_PASSWORD: randomBytes(24).toString("hex"),
      },
    },
  ).trim();
  const address = execFileSync("docker", ["port", container, "3306/tcp"], {
    encoding: "utf8",
  }).trim();
  if (!/^127\.0\.0\.1:\d+$/.test(address))
    throw new Error("Expected loopback test server");
  url = `mysql://oscar_test:${password}@${address}/oscar_test`;
  // Obtain the disposable server's public key over the local Docker control channel.
  serverKey = execFileSync(
    "docker",
    [
      "exec",
      container,
      "sh",
      "-c",
      "until test -s /var/lib/mysql/public_key.pem; do sleep 1; done; cat /var/lib/mysql/public_key.pem",
    ],
    { encoding: "utf8", timeout: 60_000 },
  );
  db = createDatabase(url, serverKey);
  const deadline = Date.now() + 90_000;
  while (!(await db.ready())) {
    if (Date.now() >= deadline)
      throw new Error("Isolated MySQL did not become ready");
    await sleep(500);
  }

  directory = await mkdtemp(join(tmpdir(), "oscar-mysql-"));
  await writeFile(join(directory, "0001_samples.sql"), schema);
  await writeFile(
    join(directory, "0002_links.sql"),
    `CREATE TABLE test_links (
    sample_id INT NOT NULL, FOREIGN KEY (sample_id) REFERENCES test_samples(id)
  ) ENGINE=InnoDB`,
  );
  await db.withSession(async (_, connection) => {
    expect(await runMigrations(connection, directory)).toBe(2);
    const [tables] = await connection.query("SHOW TABLES");
    expect(tables).toEqual([]);
    expect(await runMigrations(connection, directory, true)).toBe(2);
  });
});

afterAll(async () => {
  try {
    await db?.close();
  } finally {
    if (container) execFileSync("docker", ["stop", container]);
  }
});

it("confirms MySQL 8.4, UTC, strict mode and InnoDB on a pooled session", async () => {
  await db.withSession(async (_, c) => {
    const [rows] = await c.query<RowDataPacket[]>(`SELECT VERSION() AS version,
      @@session.time_zone AS zone, @@session.sql_mode AS modes, ENGINE AS engine
      FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='test_samples'`);
    expect(rows[0]).toMatchObject({
      version: expect.stringMatching(/^8\.4\./),
      zone: "+00:00",
      modes: expect.stringContaining("STRICT_ALL_TABLES"),
      engine: "InnoDB",
    });
    console.info("Test engine", rows[0]?.version);
  });
});

it("reports actual readiness without exposing connection metadata", async () => {
  const server = createApp("client/public", db.ready).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test port");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/ready`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  } finally {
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
  const writer = createDatabase(url, serverKey);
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
  const reader = createDatabase(url, serverKey);
  try {
    await reader.withSession(async (orm, connection) => {
      expect(await runMigrations(connection, directory, true)).toBe(0);
      const [raw] = await connection.execute<RowDataPacket[]>(
        "SELECT value FROM test_samples WHERE id BETWEEN 1 AND 5 ORDER BY id",
      );
      expect(raw.map((row) => row.value)).toEqual(values);
      const rows = await orm.select().from(samples).orderBy(samples.id);
      expect(rows.filter((row) => row.id <= 5).map((row) => row.value)).toEqual(
        values.map(BigInt),
      );
    });
  } finally {
    await reader.close();
  }
});

it("commits just one of two concurrent writes with the same request identifier", async () => {
  const results = await Promise.allSettled(
    [10, 11].map((id) =>
      db.withSession((orm) =>
        orm.insert(samples).values({ id, requestId: 10, value: 42n }).execute(),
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
        await tx.insert(samples).values({ id: 20, requestId: 20, value: 123n });
        await tx.insert(samples).values({ id: 21, requestId: 20, value: 456n });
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
    ).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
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
      await expect(
        db.withSession((_, other) => runMigrations(other, directory, true)),
      ).rejects.toThrow("lock unavailable");
    } finally {
      await owner.query(
        "SELECT RELEASE_LOCK(SHA2(CONCAT('oscar:migrate:', DATABASE()), 256))",
      );
    }
  });
});

it("rejects drift and stops after uncompleted DDL instead of trying again", async () => {
  const copy = await mkdtemp(join(tmpdir(), "oscar-drift-"));
  await writeFile(
    join(copy, "0001_samples.sql"),
    schema.replace("value BIGINT", "amount BIGINT"),
  );
  await db.withSession(async (_, c) => {
    await expect(runMigrations(c, copy, true)).rejects.toThrow("history");
    await writeFile(join(directory, "0003_conflict.sql"), schema);
    await expect(runMigrations(c, directory, true)).rejects.toMatchObject({
      code: "ER_TABLE_EXISTS_ERROR",
    });
    await expect(runMigrations(c, directory, true)).rejects.toThrow("history");
  });
});
