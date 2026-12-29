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
