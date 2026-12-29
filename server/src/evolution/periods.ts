import {
  anchor,
  shift,
  weekday,
  firstDay,
} from "../../../shared/discipline.js";
import type { Interval } from "../../../shared/evolution.js";
export type Span = { start: string; end: string };
export type Window = Span & {
  period: Interval;
  previous: Span | null;
  buckets: Span[];
  today: string;
};
const month = (day: string, n: number) => {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n, 1);
  return d.getUTCFullYear() > 9999
    ? "9999-12-31"
    : d.toISOString().slice(0, 10);
};
const days = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 86400000;
function bounds(day: string, p: Interval): Span {
  if (p === "week") {
    const start = shift(day, -weekday(day));
    return { start, end: shift(start, 6) };
  }
  const size = p === "quarter" ? 3 : p === "month" ? 1 : 12;
  const start = month(day, -((Number(day.slice(5, 7)) - 1) % size));
  const next = month(start, size);
  return { start, end: next === "9999-12-31" ? next : shift(next, -1) };
}
export function range(
  p: Interval,
  year: number,
  today: string,
  years: number[],
  focus?: string,
  annualRecords = false,
): Window {
  const chosen = focus ?? anchor(year, today);
  const full =
    p === "all"
      ? { start: firstDay, end: years.at(-1)! + "-12-31" }
      : bounds(chosen, p);
  // Measurement and group IDs are local to one annual book.
  if (annualRecords && p === "week") {
    if (full.start < year + "-01-01") full.start = year + "-01-01";
    if (full.end > year + "-12-31") full.end = year + "-12-31";
  }
  const start = full.start < firstDay ? firstDay : full.start;
  const end = [full.end, today, years.at(-1)! + "-12-31"].sort()[0]!;
  const prev =
    p === "all" || full.start <= firstDay || end < start
      ? null
      : bounds(shift(full.start, -1), p);
  if (prev && end < full.end) {
    const aligned = shift(prev.start, days(full.start, end));
    if (aligned < prev.end) prev.end = aligned;
  }
  const previous =
    prev && prev.start >= firstDay && prev.end < start ? prev : null;
  const buckets: Span[] = [];
  if (p === "all") {
    for (const y of years)
      if (y + "-01-01" <= end)
        buckets.push({
          start: y + "-01-01",
          end: y + "-12-31" > end ? end : y + "-12-31",
        });
  } else {
    for (let from = start; from <= end;) {
      const until =
        p === "year"
          ? bounds(from, "month").end
          : p === "quarter"
            ? shift(from, 6)
            : from;
      buckets.push({ start: from, end: until < end ? until : end });
      if (until >= end) break;
      from = shift(until, 1);
    }
  }
  return { period: p, today, start, end, previous, buckets };
}
export const includes = (span: Span, day: string) =>
  day >= span.start && day <= span.end;
