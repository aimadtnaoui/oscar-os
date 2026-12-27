import {
  date,
  int,
  mysqlTable,
  tinyint,
  varchar,
  datetime,
} from "drizzle-orm/mysql-core";

const key = () => int({ unsigned: true }).notNull();
const day = (name: string) => date(name, { mode: "string" }).notNull();
export const habits = mysqlTable("habits", {
  id: key().autoincrement().primaryKey(),
  start: day("starts_on"),
  last: date("last_day", { mode: "string" }),
  deletedAt: datetime("deleted_at"),
});
const habitId = () => int("habit_id", { unsigned: true }).notNull();
export const versions = mysqlTable("habit_versions", {
  id: key().autoincrement().primaryKey(),
  habitId: habitId(),
  from: day("effective_on"),
  name: varchar({ length: 120 }).notNull(),
  mask: tinyint("weekdays", { unsigned: true }).notNull(),
});
export const days = mysqlTable("habit_days", {
  habitId: habitId(),
  day: day("local_day"),
  completed: tinyint({ unsigned: true }).notNull(),
});
export const history = mysqlTable("habit_history", {
  id: key().autoincrement().primaryKey(),
  habitId: habitId(),
  day: day("local_day"),
  operation: varchar({
    length: 8,
    enum: ["create", "edit", "remove", "complete", "undo"],
  }).notNull(),
});
