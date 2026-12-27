import {
  bigint,
  char,
  int,
  mysqlTable,
  smallint,
  tinyint,
  varchar,
} from "drizzle-orm/mysql-core";

export const years = mysqlTable("workspace_years", {
  year: smallint("year_number", { unsigned: true }).primaryKey(),
});

export const settings = mysqlTable("owner_settings", {
  id: tinyint({ unsigned: true }).primaryKey(),
  activeYear: smallint("active_year", { unsigned: true })
    .notNull()
    .references(() => years.year),
  timeZone: varchar("time_zone", { length: 80 }).notNull(),
  currency: char({ length: 3 }).notNull(),
  hourCycle: tinyint("hour_cycle", { unsigned: true }).notNull(),
  revision: int({ unsigned: true }).notNull().default(1),
});

// Epoch milliseconds are within the safe integer range. Monetary BIGINTs use bigint.
export const sessions = mysqlTable("owner_sessions", {
  tokenHash: char("token_hash", { length: 64 }).primaryKey(),
  expiresMs: bigint("expires_ms", { mode: "number", unsigned: true }).notNull(),
});
export const attempts = mysqlTable("login_window", {
  id: tinyint({ unsigned: true }).primaryKey(),
  startedMs: bigint("started_ms", { mode: "number", unsigned: true }).notNull(),
  attempts: tinyint({ unsigned: true }).notNull(),
});
