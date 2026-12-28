import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  expectedSchema,
  journal,
  type Migration,
  type Table,
} from "./migration-plan.js";

function incompatible(): never {
  throw new Error("Incompatible migration schema");
}

async function select(c: PoolConnection, sql: string) {
  const [rows] = await c.query<RowDataPacket[]>({ sql, timeout: 3000 });
  return rows;
}

export async function assertEngine(c: PoolConnection) {
  const engine = await select(
    c,
    `SELECT 1 FROM information_schema.ENGINES
    WHERE ENGINE = 'InnoDB' AND SUPPORT IN ('DEFAULT','YES')
    AND TRANSACTIONS = 'YES' AND DATABASE() IS NOT NULL`,
  );
  if (engine.length !== 1) incompatible();
}

function checkColumns(table: Table, rows: RowDataPacket[]) {
  if (rows.length !== table.columns.length) incompatible();
  for (const [index, column] of table.columns.entries()) {
    const row = rows[index];
    // MariaDB reports integer display widths and the literal "NULL" for
    // nullable defaults. MySQL 8 omits widths and returns a SQL NULL.
    if (!row) incompatible();
    const type = String(row.kind)
      .toLowerCase()
      .replace(/^((?:tiny|small|big)?int)\(\d+\)/, "$1");
    const extra = String(row.flags)
      .toLowerCase()
      .replace("default_generated", "")
      .trim();
    const value =
      row.initial === null || row.initial === "NULL"
        ? undefined
        : String(row.initial).toLowerCase();
    if (
      row.field !== column.name ||
      type !== column.type ||
      (row.nullable === "YES") !== column.nullable ||
      (column.charset && row.encoding !== column.charset) ||
      (column.collation && row.collation_name !== column.collation) ||
      value !== column.defaultValue ||
      extra !==
        (column.auto
          ? "auto_increment"
          : column.update
            ? "on update current_timestamp(6)"
            : "")
    )
      incompatible();
  }
}

// MySQL wraps expressions and annotates literals with their character set.
// The migration grammar allows only simple checks with numeric or date literals.
function predicate(value: string) {
  return (
    value
      .toLowerCase()
      .replaceAll("`", "")
      // MySQL 8 can return escaped quotes around a charset-prefixed DATE.
      .replace(
        /(?:_(?:utf8(?:mb[34])?|latin1))?\\?'(\d{4}-\d{2}-\d{2})\\?'/g,
        "'$1'",
      )
      .replace(/\s+/g, "")
      .replace(/^\((.*)\)$/, "$1")
  );
}

// Inspect live metadata, never the contents of owner tables. Batch across all
// tables so readiness is independent of the number of migration files.
export async function inspectSchema(
  c: PoolConnection,
  files: Migration[],
  allowEmpty = false,
) {
  const tables = await select(
    c,
    `SELECT TABLE_NAME AS tbl, ENGINE AS engine, TABLE_TYPE AS kind, VERSION() LIKE '%MariaDB%' AS maria
    FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()`,
  );
  if (!tables.length && allowEmpty && files.length === 0) return false;
  const expected = expectedSchema(files);
  if (
    tables.length !== expected.size ||
    tables.some(
      (t) =>
        t.engine !== "InnoDB" ||
        t.kind !== "BASE TABLE" ||
        !expected.has(t.tbl),
    )
  )
    incompatible();
  const columns = await select(
    c,
    `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS field, COLUMN_TYPE AS kind,
    IS_NULLABLE AS nullable, CHARACTER_SET_NAME AS encoding, COLLATION_NAME AS collation_name,
    COLUMN_DEFAULT AS initial, EXTRA AS flags FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION`,
  );
  const indexes = await select(
    c,
    `SELECT TABLE_NAME AS tbl, INDEX_NAME AS idx, NON_UNIQUE AS non_unique,
      GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS fields, COUNT(SUB_PART) AS prefixes
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
    GROUP BY TABLE_NAME,INDEX_NAME,NON_UNIQUE`,
  );
  const refs = await select(
    c,
    `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS field,
    REFERENCED_TABLE_SCHEMA=DATABASE() AS local_ref, REFERENCED_TABLE_NAME AS parent,
    REFERENCED_COLUMN_NAME AS target FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`,
  );
  const unsafeReferences = await select(
    c,
    `SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA=DATABASE() AND (DELETE_RULE NOT IN ('RESTRICT','NO ACTION')
    OR UPDATE_RULE NOT IN ('RESTRICT','NO ACTION'))`,
  );
  if (unsafeReferences.length) incompatible();
  const checks = await select(
    c,
    Number(tables[0]?.maria)
      ? `SELECT TABLE_NAME AS tbl, CHECK_CLAUSE AS expression_text FROM information_schema.CHECK_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA=DATABASE()`
      : `SELECT t.TABLE_NAME AS tbl, c.CHECK_CLAUSE AS expression_text
        FROM information_schema.TABLE_CONSTRAINTS t
        JOIN information_schema.CHECK_CONSTRAINTS c
          ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME
        WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' AND t.ENFORCED='YES'`,
  );
  const triggers = await select(
    c,
    `SELECT 1 FROM information_schema.TRIGGERS
    WHERE EVENT_OBJECT_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='oscar_migrations'`,
  );
  if (triggers.length) incompatible();
  for (const table of expected.values()) {
    checkColumns(
      table,
      columns.filter((r) => r.tbl === table.name),
    );
    const keys = indexes.filter((i) => i.tbl === table.name);
    if (
      keys.filter((k) => Number(k.non_unique) === 0).length !==
        table.indexes.filter((i) => i.unique).length ||
      !table.indexes.every((i) =>
        keys.some(
          (k) =>
            (!i.name || k.idx === i.name) &&
            k.fields === i.keys &&
            Number(k.prefixes) === 0 &&
            (Number(k.non_unique) === 0) === i.unique,
        ),
      )
    )
      incompatible();
    const links = refs.filter((r) => r.tbl === table.name);
    if (
      links.length !== table.references.length ||
      links.some(
        (r) =>
          !Number(r.local_ref) ||
          !table.references.includes(`${r.field}:${r.parent}:${r.target}`),
      )
    )
      incompatible();
    const predicates = checks
      .filter((r) => r.tbl === table.name)
      .map((r) => predicate(r.expression_text));
    const required = table.columns.flatMap((col) =>
      col.check ? [predicate(col.check)] : [],
    );
    if (
      predicates.length !== required.length ||
      required.some((rule) => !predicates.includes(rule))
    )
      incompatible();
  }
  return true;
}

export function historyError(): never {
  throw new Error("Migration history needs review");
}

export async function history(c: PoolConnection, files: Migration[]) {
  const journalRows = await select(
    c,
    `SELECT ENGINE AS engine FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${journal.name}' AND TABLE_TYPE='BASE TABLE'`,
  );
  if (!journalRows.length)
    return { count: 0, interrupted: false, exists: false };
  if (journalRows.length !== 1 || journalRows[0]?.engine !== "InnoDB")
    incompatible();
  const rows = await select(
    c,
    `SELECT name, checksum, started_at IS NOT NULL AS started, applied_at IS NOT NULL AS done,
    applied_at >= started_at AS time_ordered FROM oscar_migrations ORDER BY name`,
  );
  let interrupted = false;
  for (const [index, row] of rows.entries()) {
    const file = files[index];
    if (
      !file ||
      interrupted ||
      file.name !== row.name ||
      file.checksum !== row.checksum ||
      !Number(row.started) ||
      (Number(row.done) && !Number(row.time_ordered))
    )
      historyError();
    interrupted = !Number(row.done);
  }
  return {
    count: rows.length - Number(interrupted),
    interrupted,
    exists: true,
  };
}

export async function verifyCurrent(c: PoolConnection, files: Migration[]) {
  const current = await history(c, files);
  if (current.interrupted || current.count !== files.length) historyError();
  await inspectSchema(c, files);
}
