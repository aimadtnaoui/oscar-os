import { rate, shift, versionAt, weekday } from "../../../shared/discipline.js";
import { aggregate, type Sources } from "./core.js";
import type { Span } from "./periods.js";

// Keep one counter per requested span, even when comparing decades.
function counters() {
  const values = new Map<Span, { done: number; total: number }>();
  return {
    add(span: Span, done: number, total = 1) {
      const v = values.get(span) ?? { done: 0, total: 0 };
      v.done += done;
      v.total += total;
      values.set(span, v);
    },
    read(span: Span) {
      const v = values.get(span);
      return rate(v?.done ?? 0, v?.total ?? 0);
    },
  };
}

export function disciplineMetrics(
  { habits, window: w, result, books }: Sources,
  mode: "detail" | "sport" | "annual" = "detail",
) {
  const links = new Set(
    mode === "sport"
      ? books.flatMap((b) =>
          b.entries
            .filter((e) => e.kind === "routine" && e.category === "الرياضة")
            .map((e) => e.habit),
        )
      : [],
  );
  const start = w.previous?.start ?? w.start;
  const selected = habits
    .filter(
      (h) =>
        h.start <= w.end &&
        (!h.last || h.last >= start) &&
        (mode !== "sport" ||
          links.has(h.id) ||
          h.versions.some((v) => v.name === "الرياضة")),
    )
    .map((h) => ({ h, marks: new Set(h.done), counts: counters() }));
  if (!selected.length) return;
  const all = counters();
  const heat = mode === "detail" && w.period !== "all";
  if (heat) result.days = [];
  let i = 0;
  for (let d = start; d <= w.end; d = shift(d, 1)) {
    if (d < w.start && w.previous && d > w.previous.end) continue;
    while (i < w.buckets.length && w.buckets[i]!.end < d) i++;
    const current = d >= w.start;
    const span = current ? w.buckets[i]! : w.previous!;
    const bit = 1 << weekday(d);
    let done = 0,
      total = 0;
    for (const { h, marks, counts } of selected) {
      if (
        d < h.start ||
        (h.last && d > h.last) ||
        !(versionAt(h, d).mask & bit)
      )
        continue;
      const n = Number(marks.has(d));
      done += n;
      total++;
      if (mode !== "annual") {
        counts.add(span, n);
        if (current && w.period !== "all") counts.add(w, n);
      }
    }
    all.add(span, done, total);
    if (current && w.period !== "all") {
      all.add(w, done, total);
      if (heat) result.days!.push({ day: d, ...rate(done, total) });
    }
    if (d === w.end) break;
  }
  if (mode !== "sport")
    result.lines.adherence = [
      aggregate("الالتزام العام", w, (b) => all.read(b).percent),
    ];
  if (mode === "annual") return;
  const series = selected
    .filter(({ h }) => !h.last || h.last >= w.start)
    .map(({ h, counts }) =>
      aggregate(
        versionAt(h, w.end).name + (h.last ? " · سابقة" : ""),
        w,
        (b) => counts.read(b).percent,
      ),
    );
  if (mode === "sport") {
    result.lines.sport = series;
    return;
  }
  result.lines.habits = series;
  result.lines.checks = [
    aggregate("منجزة", w, (b) => {
      const c = all.read(b);
      return c.total ? c.done : null;
    }),
    aggregate("غير منجزة", w, (b) => {
      const c = all.read(b);
      return c.total ? c.total - c.done : null;
    }),
  ];
}
