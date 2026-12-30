import type { Book } from "../../../shared/annual/model.js";
import type { Habit } from "../../../shared/discipline.js";
import type { Series, Point, Metrics } from "../../../shared/evolution.js";
import type { Window, Span } from "./periods.js";
export type Sources = {
  plans?: Map<string, import("../../../shared/monthly.js").Plan>;
  books: Book[];
  habits: Habit[];
  window: Window;
  result: Metrics;
  retired: Set<string>;
};
type Value = bigint | number | string | null;
export const str = (v: Value) => (v === null ? null : String(v));
export const point = (day: string, value: Value): Point => ({
  day,
  value: str(value),
});
export function line(
  name: string,
  points: Point[],
  value: Value,
  previous: Value = null,
): Series {
  return { name, points, value: str(value), previous: str(previous) };
}
export function aggregate(
  name: string,
  w: Window,
  read: (span: Span) => Value,
): Series {
  const points = w.buckets.map((b) => point(b.end, read(b)));
  return line(
    name,
    points,
    w.period === "all" ? (points.at(-1)?.value ?? null) : read(w),
    w.period === "all"
      ? (points.at(-2)?.value ?? null)
      : w.previous
        ? read(w.previous)
        : null,
  );
}
export function observed(name: string, all: Point[], w: Window): Series {
  const points = all.filter((p) => p.day >= w.start && p.day <= w.end);
  const latest = points.at(-1);
  const before =
    w.previous &&
    all.findLast((p) => p.day >= w.previous!.start && p.day <= w.previous!.end);
  return line(
    name,
    points,
    latest?.value ?? null,
    latest ? (before?.value ?? null) : null,
  );
}
