import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { databaseOptions } from "../server/src/database/config";
import { runtimeDatabase } from "../server/src/database/database";
import {
  approvalFrom,
  readMigrations,
} from "../server/src/database/migrations";

const sample = randomBytes(16).toString("hex") + "#@:/%";
const authority = "test:" + encodeURIComponent(sample) + "@";

it("decodes credentials once and enforces verified TLS for remote MySQL", () => {
  const config = databaseOptions(
    "mysql://" + authority + "db.example.org:3307/oscar_test",
  );
  expect(config.password).toBe(sample);
  expect(config).toMatchObject({
    host: "db.example.org",
    port: 3307,
    user: "test",
    database: "oscar_test",
    ssl: {
      rejectUnauthorized: true,
      verifyIdentity: true,
      minVersion: "TLSv1.2",
    },
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    multipleStatements: false,
    allowPublicKeyRetrieval: false,
    flags: ["-LOCAL_FILES"],
    timezone: "Z",
    connectionLimit: 4,
    waitForConnections: false,
  });
});

it("limits the local connection exception to loopback, allowing TLS opt-in", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const url = "mysql://" + authority + host + "/test";
    expect(databaseOptions(url).ssl).toBeUndefined();
    expect(databaseOptions(url + "?ssl=true").ssl).toMatchObject({
      verifyIdentity: true,
    });
  }
  expect(
    databaseOptions("mysql://" + authority + "localhost.example.org/test").ssl,
  ).toBeDefined();
});

it.each([
  "",
  "localhost",
  "localhost:0/test",
  "localhost:65536/test",
  "localhost/test/other",
  "localhost/test/../other",
  "localhost/test/%2e%2e/other",
  "localhost/test ",
  "localhost/test?ssl=true&ssl=false",
  "localhost/test?multipleStatements=true",
  "localhost/test?ssl=false",
  "localhost/test#fragment",
  "192.0.2.7/test",
])("fails closed for an invalid authority or option (%s)", (suffix) => {
  expect(() => databaseOptions("mysql://" + authority + suffix)).toThrow(
    /^Invalid database configuration$/,
  );
});

it("rejects invalid encoded credentials without retaining the URL", () => {
  for (const bad of ["%00", "%ZZ"]) {
    expect(() =>
      databaseOptions("mysql://test:" + bad + "@localhost/db"),
    ).toThrow(/^Invalid database configuration$/);
  }
});

it("keeps the application alive without echoing a broken DATABASE_URL", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DATABASE_URL", sample);
  try {
    const db = runtimeDatabase();
    expect(await db.ready()).toBe(false);
    expect(warn.mock.calls).toEqual([
      ["Database configuration absent or invalid. Readiness unavailable."],
    ]);
    await db.close();
  } finally {
    vi.unstubAllEnvs();
    warn.mockRestore();
  }
});

it.each([
  ["0002_gap.sql", "CREATE TABLE demo (id INT) ENGINE=InnoDB"],
  ["0001_change.sql", "ALTER TABLE demo ADD value INT"],
  ["0001_double.sql", "CREATE TABLE demo (id INT) ENGINE=InnoDB; SELECT 1"],
  ["0001_drop.manual.sql", "DROP TABLE habits"],
  ["0001_loss.manual.sql", "ALTER TABLE habits DROP COLUMN id"],
  ["0001_data.sql", "DELETE FROM owner_settings"],
  ["0001_reset.manual.sql", "TRUNCATE TABLE annual_entries"],
  [
    "0001_copy.sql",
    "CREATE TABLE copy (id INT) AS SELECT SLEEP(10) ENGINE=InnoDB",
  ],
  [
    "0001_nested.sql",
    "CREATE TABLE demo (id INT CHECK (SLEEP(20))) ENGINE=InnoDB",
  ],
  ["0001_code.sql", "CREATE TABLE demo (id INT /*! UNIQUE */) ENGINE=InnoDB"],
  ["0001_forged.sql", "CREATE TABLE oscar_migrations (id INT) ENGINE=InnoDB"],
  ["0001_engine.sql", "CREATE TABLE demo (id INT) ENGINE=MyISAM"],
])("rejects unapproved migrations before execution: %s", async (file, sql) => {
  const dir = await mkdtemp(join(tmpdir(), "oscar-migration-"));
  await writeFile(join(dir, file), sql);
  await expect(readMigrations(dir)).rejects.toThrow(/migration/);
});

it("does not accept a blanket approval, partial digest or an omitted restore reference", () => {
  const args = ["--approve", "0012_example.manual.sql", "b".repeat(64)];
  for (const values of [
    ["--approve"],
    args,
    [...args, "--restored-backup="],
    ["--recover", "0012_example.sql", "1234", "--restored-backup=x"],
  ]) {
    expect(() => approvalFrom(values)).toThrow("approval");
  }
});
