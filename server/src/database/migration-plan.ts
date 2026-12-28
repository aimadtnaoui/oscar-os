import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// This is a small allowlist, not a general SQL parser. No expressions, comments,
// quoted identifiers, table options or data-copy clauses outside this grammar.
function invalid(): never {
  throw new Error("Unsupported migration");
}

const columnPattern = new RegExp(
  [
    "^(?<name>[a-z_][a-z0-9_]{0,63}) ",
    String.raw`(?<type>(?:TINYINT|SMALLINT|INT|BIGINT)(?: UNSIGNED)?|DATE|DATETIME\(6\)|(?:VAR)?CHAR\([1-9]\d{0,3}\)|TEXT|MEDIUMTEXT|MEDIUMBLOB|ENUM\('[a-z_]+'(?:,'[a-z_]+')*\))`,
    "(?: CHARACTER SET (?<charset>ascii|utf8mb4))?(?: COLLATE (?<collation>ascii_bin))?",
    "(?<nullability> NOT NULL| NULL)?(?<auto> AUTO_INCREMENT)?(?<primary> PRIMARY KEY)?(?<unique> UNIQUE)?",
    String.raw`(?: DEFAULT (?<value>1|CURRENT_TIMESTAMP\(6\)))?(?<update> ON UPDATE CURRENT_TIMESTAMP\(6\))?`,
    String.raw`(?<check> CHECK \((?:\k<name> (?:BETWEEN \d+ AND \d+|IN \(\d+(?:,\d+)*\)|(?:>=|>|=) (?:\d+|'\d{4}-\d{2}-\d{2}'))|JSON_VALID\(\k<name>\))\))?$`,
  ].join(""),
);

function column(definition: string) {
  const field = columnPattern.exec(definition)?.groups;
  if (!field?.name || !field.type) invalid();
  return {
    name: field.name,
    type: field.type.toLowerCase(),
    charset: field.charset,
    collation: field.collation,
    nullable: field.nullability !== " NOT NULL" && !field.primary,
    auto: Boolean(field.auto),
    primary: Boolean(field.primary),
    unique: Boolean(field.unique),
    defaultValue: field.value?.toLowerCase(),
    update: Boolean(field.update),
    check: field.check?.slice(" CHECK (".length, -1),
  };
}

export type Table = {
  name: string;
  columns: ReturnType<typeof column>[];
  indexes: { name?: string; keys: string; unique: boolean }[];
  references: string[];
};

function table(sql: string): Table {
  const match =
    /^CREATE TABLE ([a-z_][a-z0-9_]{0,63})\s*\((.+)\)\s*ENGINE\s*=\s*InnoDB;?$/.exec(
      sql,
    );
  if (!match?.[1] || !match[2]) invalid();
  const result: Table = {
    name: match[1],
    columns: [],
    indexes: [],
    references: [],
  };
  // Split only top-level commas, including when a CHECK contains IN (...).
  let depth = 0;
  let part = "";
  for (const char of match[2] + ",") {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (depth < 0) invalid();
    if (depth || char !== ",") {
      part += char;
      continue;
    }
    const item = part.trim();
    part = "";
    const index =
      /^(PRIMARY KEY|INDEX ([a-z_][a-z0-9_]*)) \(([a-z_][a-z0-9_]*(?:, ?[a-z_][a-z0-9_]*)*)\)$/.exec(
        item,
      );
    const fk =
      /^FOREIGN KEY \(([a-z_][a-z0-9_]*)\) REFERENCES ([a-z_][a-z0-9_]*)\(([a-z_][a-z0-9_]*)\)$/.exec(
        item,
      );
    if (index?.[3]) {
      result.indexes.push({
        name: index[2] ?? "PRIMARY",
        keys: index[3].replaceAll(" ", ""),
        unique: !index[2],
      });
    } else if (fk) {
      if (fk[2] === "oscar_migrations") invalid();
      result.references.push(`${fk[1]}:${fk[2]}:${fk[3]}`);
    } else {
      const field = column(item);
      if (result.columns.some((c) => c.name === field.name)) invalid();
      result.columns.push(field);
      if (field.primary)
        result.indexes.push({
          name: "PRIMARY",
          keys: field.name,
          unique: true,
        });
      if (field.unique) result.indexes.push({ keys: field.name, unique: true });
    }
  }
  if (depth || !result.columns.length) invalid();
  const primary = result.indexes
    .find((i) => i.name === "PRIMARY")
    ?.keys.split(",");
  for (const field of result.columns)
    if (primary?.includes(field.name)) field.nullable = false;
  return result;
}

export const journalSql = `CREATE TABLE oscar_migrations (
  name VARCHAR(128) CHARACTER SET ascii PRIMARY KEY,
  checksum CHAR(64) CHARACTER SET ascii NOT NULL,
  started_at DATETIME(6) NOT NULL,
  applied_at DATETIME(6) NULL
) ENGINE=InnoDB`;
export const journal = table(journalSql.replace(/\s+/g, " "));

function parse(name: string, sql: string) {
  const manual = name.endsWith(".manual.sql");
  if (/[^\x20-\x7e\n\t]/.test(sql)) invalid();
  const normalized = sql.replace(/\s+/g, " ");
  const add =
    /^ALTER TABLE ([a-z_][a-z0-9_]{0,63}) ADD COLUMN ([a-z_][a-z0-9_]{0,63} (?:INT|BIGINT|DATE|DATETIME\(6\)|VARCHAR\([1-9]\d{0,3}\)) NULL);?$/.exec(
      normalized,
    );
  const change =
    manual && add?.[1] && add[2]
      ? { name: add[1], field: column(add[2]) }
      : table(normalized);
  if (change.name === journal.name) invalid();
  return {
    name,
    sql,
    manual,
    change,
    checksum: createHash("sha256").update(sql).digest("hex"),
  };
}

export type Migration = ReturnType<typeof parse>;

export async function readMigrations(directory: string) {
  const files = (await readdir(directory))
    .filter((name) => name !== "README.md")
    .sort();
  if (!files.length) throw new Error("Missing migrations");
  const plan = await Promise.all(
    files.map(async (name, i) => {
      if (
        !/^\d{4}_[a-z0-9_]+(?:\.manual)?\.sql$/.test(name) ||
        Number(name.slice(0, 4)) !== i + 1 ||
        name.length > 128
      )
        throw new Error("Invalid migration sequence");
      const sql = (await readFile(join(directory, name), "utf8"))
        .replaceAll("\r\n", "\n")
        .trim();
      return parse(name, sql);
    }),
  );
  expectedSchema(plan);
  return plan;
}

export function expectedSchema(files: Migration[]) {
  const tables = new Map([[journal.name, journal]]);
  for (const { change } of files) {
    const existing = tables.get(change.name);
    if ("field" in change) {
      if (
        !existing ||
        existing.columns.some((c) => c.name === change.field.name)
      )
        invalid();
      tables.set(change.name, {
        ...existing,
        columns: [...existing.columns, change.field],
      });
    } else {
      if (existing) invalid();
      tables.set(change.name, change);
    }
  }
  return tables;
}

export function fingerprint(files: Migration[]) {
  return createHash("sha256")
    .update(JSON.stringify(files.map((f) => [f.name, f.checksum])))
    .digest("hex");
}
