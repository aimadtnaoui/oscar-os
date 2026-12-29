import {
  byDay,
  isGoal,
  rate,
  type Entry,
} from "../../../shared/annual/model.js";
import { nextSession } from "../../../shared/annual/dashboard.js";
import type { Point } from "../../../shared/evolution.js";
import { observed, point, line, type Sources } from "./core.js";
import { includes } from "./periods.js";
import { disciplineMetrics } from "./discipline.js";

// A same-day correction or additional reading replaces the earlier close.
function endOfDay(rows: Entry[]) {
  const map = new Map<string, Entry>();
  for (const e of rows.sort(byDay)) map.set(e.day!, e);
  return [...map.values()];
}
export function totals(groups: Entry[], readings: Entry[]) {
  const ids = new Set(groups.map((g) => g.id)),
    latest = new Map<string, bigint>(),
    values = new Map<string, bigint>();
  let total = 0n;
  for (const row of readings) {
    if (!ids.has(row.ref!)) continue;
    const count = BigInt(row.count!);
    total += count - (latest.get(row.ref!) ?? 0n);
    latest.set(row.ref!, count);
    if (latest.size === ids.size) values.set(row.day!, total);
  }
  return Array.from(values, ([d, v]) => point(d, v));
}
export function groupMetrics({ books, window: w, result, retired }: Sources) {
  const rows = books.at(-1)!.entries;
  const groups = rows.filter((e) => e.kind === "group"),
    readings = rows
      .filter((e) => e.kind === "reading" && e.day! <= w.end)
      .sort(byDay);
  const active = groups.filter((g) => !retired.has(g.goal!));
  const all = totals(active, readings);
  function reading(name: string, points: Point[]) {
    const series = observed(name, points, w);
    const last = points.at(-1);
    if (last && !series.points.length) {
      series.value = last.value;
      series.description = "آخر قراءة · " + last.day;
    }
    return series;
  }
  function change(name: string, points: Point[]) {
    const selected = points.filter((p) => includes(w, p.day));
    const base = points.findLast((p) => p.day < w.start) ?? selected[0];
    const changes = base
      ? selected
          .filter((p) => p.day > base.day)
          .map((p) => point(p.day, BigInt(p.value!) - BigInt(base.value!)))
      : [];
    return {
      ...line(name, changes, changes.at(-1)?.value ?? null),
      description: base ? "مقارنة بقراءة " + base.day : "تحتاج إلى قراءتين",
    };
  }
  result.lines.total = [reading("مجموع العضويات", all)];
  result.lines.growth = [change("صافي العضويات", all)];
  result.lines.readings = [];
  result.ranking = [];
  for (const g of groups) {
    const name = g.name! + (retired.has(g.goal!) ? " · سابقة" : "");
    const points = endOfDay(readings.filter((r) => r.ref === g.id)).map((r) =>
      point(r.day!, r.count!),
    );
    const value = reading(name, points);
    result.lines.readings.push(value);
    result.lines.growth.push(change(name, points));
    if (!retired.has(g.goal!))
      result.ranking.push({ name, count: value.value });
  }
  result.ranking.sort((a, b) =>
    Number(BigInt(b.count ?? -1) - BigInt(a.count ?? -1)),
  );
  result.lines.audience = rows
    .filter(isGoal)
    .filter((g) => g.mode === "members")
    .map((g) => {
      const points = totals(
        active.filter((e) => e.goal === g.id),
        readings,
      );
      const s = reading(
        g.name,
        points.map((p) =>
          point(p.day, rate(BigInt(p.value!), BigInt(g.count!))),
        ),
      );
      s.description = [
        s.description,
        "المستهدف " + g.count!.toLocaleString("en-US") + " عضوية",
      ]
        .filter(Boolean)
        .join(" · ");
      return s;
    });
}
export function bodyMetrics(source: Sources) {
  const { books, window: w, result } = source;
  const related = (entries: Entry[]) => {
    const ids = new Set(
      entries
        .filter((e) => e.mode === "care" || e.mode === "body")
        .map((e) => e.id),
    );
    return entries.filter((e) => ids.has(e.goal!));
  };
  if (w.period === "all") {
    result.photos = books
      .flatMap((b) =>
        related(b.entries)
          .filter((e) => e.photo && e.day && e.day <= w.today)
          .map((e) => ({
            id: e.photo!,
            day: e.day!,
            label: e.category ?? e.name ?? "صورة",
          })),
      )
      .sort((a, b) => a.day.localeCompare(b.day));
    return;
  }
  disciplineMetrics(source, "sport");
  const rows = related(books.at(-1)!.entries);
  const care = new Set(
    books
      .at(-1)!
      .entries.filter((e) => e.mode === "care")
      .map((e) => e.id),
  );
  result.lines.measurements = rows
    .filter((e) => e.kind === "metric")
    .map((m) => {
      const list = endOfDay(
        rows.filter((e) => e.kind === "measure" && e.ref === m.id),
      ).map((e) => point(e.day!, e.value!));
      return observed(m.name!, list, w);
    });
  result.events = rows
    .filter(
      (e) =>
        e.day &&
        includes(w, e.day) &&
        (e.kind === "treatment" || (e.kind === "cost" && care.has(e.goal!))),
    )
    .map((e) => ({
      day: e.day!,
      label:
        (e.kind === "treatment" ? "جلسة بروتين · " : "مصروف عناية · ") + e.name,
    }));
  for (const g of books.at(-1)!.entries.filter((e) => e.mode === "care")) {
    const last = rows
      .filter((e) => e.goal === g.id && e.kind === "treatment")
      .sort(byDay)
      .at(-1);
    if (last && last.day! <= w.end) {
      const day = last.next ?? nextSession(last.day!);
      if (
        !includes(w, last.day!) &&
        !includes(w, day) &&
        !(w.end === w.today && day > w.today)
      )
        continue;
      result.events.push({
        label:
          day < w.today
            ? "موعد بروتين سابق دون جلسة مسجّلة"
            : "موعد البروتين المقبل",
        day,
        planned: true,
      });
    }
  }
  result.events.sort((a, b) => a.day.localeCompare(b.day));
}
