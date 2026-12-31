import { targetsFor } from "../monthly/targets.js";
import { standardGoals } from "../../../shared/monthly.js";
import { results } from "../monthly/results.js";
import type { Axis, Metrics } from "../../../shared/evolution.js";
import { type Sources, point, line } from "./core.js";
import { financial } from "./ledger.js";
import { disciplineMetrics } from "./discipline.js";
import { bodyMetrics, groupMetrics } from "./observations.js";
import { goalMetrics, completed } from "./goals.js";

function annual(s: Sources) {
  financial(s, true);
  disciplineMetrics(s, "annual");
  const { lines } = s.result;
  const counts = s.books.map((b) =>
    point(
      b.year + "-12-31" > s.window.end ? s.window.end : b.year + "-12-31",
      completed(b),
    ),
  );
  s.result.lines = {
    closing: lines.cash!,
    yearlyFlows: lines.flows!,
    yearlyRate: lines.adherence ?? [],
    achieved: [
      line(
        "الأهداف المحققة",
        counts,
        counts.at(-1)?.value ?? null,
        counts.at(-2)?.value ?? null,
      ),
    ],
  };
}
const providers: Record<Axis, (s: Sources) => void> = {
  monthly(s) {
    const data = new Map<string, { planned: number; achieved: number[] }>();
    for (const [month, plan] of s.plans ?? []) {
      const book = s.books.find((b) => b.year === +month.slice(0, 4));
      if (!book) continue;
      const { core } = targetsFor(month, s.window.today, book.entries);
      const goals = [...core, ...standardGoals(month, plan).goals];
      const { achieved } = results(
        month,
        s.window.today,
        { ...plan, goals },
        book.entries,
        s.habits,
      );
      data.set(month, { planned: goals.length, achieved });
    }
    s.result.lines.monthlyGoals = ["المحققة", "المحددة"].map((label, i) => {
      const count = (day: string) => {
        const m = data.get(day.slice(0, 7));
        return m
          ? i
            ? m.planned
            : (m.achieved[+day.slice(-2) - 1] ?? null)
          : null;
      };
      return line(
        label,
        s.window.buckets.map((b) => point(b.end, count(b.end))),
        count(s.window.end),
        s.window.previous ? count(s.window.previous.end) : null,
      );
    });
  },
  finance: financial,
  discipline: disciplineMetrics,
  goals: goalMetrics,
  groups: groupMetrics,
  body: bodyMetrics,
  years: annual,
};
export function calculate(
  axis: Axis,
  source: Omit<Sources, "result">,
): Metrics {
  const result: Metrics = { lines: {} };
  if (source.window.buckets.length) providers[axis]({ ...source, result });
  return result;
}
