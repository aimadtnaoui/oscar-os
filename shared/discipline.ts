import { z } from "zod";
import { firstYear } from "./workspace.js";

export const firstDay = firstYear + "-01-01";
export const everyDay = 127;
export const dayNames = [
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
  "الأحد",
];
const id = z.int().positive();
const date = z.iso.date();
const details = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u)
    .refine((n) => /[\p{L}\p{N}\p{S}]/u.test(n)),
  mask: z.int().min(1).max(everyDay),
};
const command = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("create"), ...details }),
  z.strictObject({ kind: z.literal("edit"), id, ...details }),
  z.strictObject({ kind: z.literal("remove"), id }),
  z.strictObject({ kind: z.literal("mark"), id, day: date, done: z.boolean() }),
]);
const year = z.int().min(firstYear).max(9999);
const priorVersion = z.strictObject({ from: date, ...details });
const inverse = z.strictObject({
  id,
  change: command,
  previous: z.array(priorVersion).max(2),
});
const ticket = z.strictObject({ inverse, signature: z.string().length(64) });
export type HabitInverse = z.infer<typeof inverse>;
export const disciplineRequest = z.union([
  z.strictObject({ year }),
  z.strictObject({
    year,
    today: date,
    revision: id,
    reverse: ticket,
    redo: z.boolean(),
  }),
  z.strictObject({ year, today: date, revision: id, change: command }),
]);
export const snapshot = z.strictObject({
  receipt: ticket.optional(),
  year,
  today: date,
  untilTomorrowMs: z.int().positive(),
  revision: id,
  habits: z.array(
    z.strictObject({
      id,
      start: date,
      last: date.nullable(),
      versions: z.array(z.strictObject({ from: date, ...details })).min(1),
      done: z.array(date),
    }),
  ),
});
export type DisciplineRequest = z.infer<typeof disciplineRequest>;
export type Change = z.infer<typeof command>;
export type Journal = z.infer<typeof snapshot>;
export type Habit = Journal["habits"][number];

const morocco = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Casablanca",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function localDay(now: Date) {
  return morocco.format(now);
}
// Determine the next actual Moroccan midnight, including 23/25-hour days.
// Clients may have a different time zone database or an inaccurate clock.
export function untilTomorrow(now: Date) {
  const today = localDay(now);
  let low = 0,
    high = 26 * 3600000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDay(new Date(now.getTime() + middle)) === today) low = middle;
    else high = middle;
  }
  return high;
}
// Civil-date arithmetic never adds hours to a Moroccan timestamp.
export function shift(day: string, n: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.getUTCFullYear() > 9999
    ? "9999-12-31"
    : d.toISOString().slice(0, 10);
}
export function weekday(day: string) {
  return (new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7;
}
export function anchor(year: number, today: string) {
  return today < year + "-01-01"
    ? year + "-01-01"
    : today > year + "-12-31"
      ? year + "-12-31"
      : today;
}
export function overlapsYear(h: Habit, year: number) {
  return h.start <= year + "-12-31" && (!h.last || h.last >= year + "-01-01");
}
export function versionAt(h: Habit, day: string) {
  return h.versions.findLast((v) => v.from <= day) ?? h.versions[0]!;
}
export function status(h: Habit, day: string, today: string) {
  if (day < h.start || (h.last && day > h.last)) return "outside";
  if (!(versionAt(h, day).mask & (1 << weekday(day)))) return "off";
  if (day > today) return "future";
  if (h.done.includes(day)) return "done";
  return day === today ? "pending" : "missed";
}
export function editable(state: ReturnType<typeof status>) {
  return state === "done" || state === "pending" || state === "missed";
}

export function rate(done: number, total: number) {
  return {
    done,
    total,
    percent: total
      ? done === total
        ? 100
        : Math.min(99.9, Math.round((done * 1000) / total) / 10)
      : null,
  };
}
export function periods(habits: Habit[], day: string, today: string) {
  const year = day.slice(0, 4);
  const monday = shift(day, -weekday(day));
  const sunday = shift(monday, 6);
  const min = monday < year + "-01-01" ? monday : year + "-01-01";
  const max = sunday > year + "-12-31" ? sunday : year + "-12-31";
  const bucket = () => ({ done: 0, total: 0 });
  const buckets = {
    day: bucket(),
    week: bucket(),
    month: bucket(),
    year: bucket(),
  };
  const increment = (key: keyof typeof buckets, done: boolean) => {
    buckets[key].total++;
    if (done) buckets[key].done++;
  };
  for (const h of habits) {
    const checked = new Set(h.done);
    const end = [max, today, h.last ?? max].sort()[0]!;
    for (let d = h.start > min ? h.start : min; d <= end; d = shift(d, 1)) {
      if (versionAt(h, d).mask & (1 << weekday(d))) {
        const done = checked.has(d);
        if (d === day) increment("day", done);
        if (d >= monday && d <= sunday) increment("week", done);
        if (d.startsWith(day.slice(0, 7))) increment("month", done);
        if (d.startsWith(year)) increment("year", done);
      }
      if (d === end) break;
    }
  }
  const result = (key: keyof typeof buckets) =>
    rate(buckets[key].done, buckets[key].total);
  return {
    day: result("day"),
    week: result("week"),
    month: result("month"),
    year: result("year"),
  };
}
