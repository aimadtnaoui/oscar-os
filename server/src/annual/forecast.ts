import {
  amount,
  isGoal,
  type Entry,
  type Forecast,
  type Goal,
} from "../../../shared/annual/model.js";
import { linked, memberHistory } from "../../../shared/annual/milestones.js";
import { balance, sum } from "../../../shared/annual/money.js";
import { elapsed } from "../../../shared/annual/progress.js";
import { shift } from "../../../shared/discipline.js";

type Estimate = Omit<Forecast, "id" | "change">;
const unavailable = { status: "unavailable" } as const;
const reached = { status: "reached" } as const;

function projected(
  start: string,
  day: string,
  remaining: bigint,
  gain: bigint,
): Estimate {
  const days = BigInt(elapsed(start, day));
  if (!days || gain <= 0n) return unavailable;
  // Round up to the first full civil day on which the target can be met.
  const wait = (remaining * days + gain - 1n) / gain;
  if (wait > BigInt(elapsed(day, "9999-12-31"))) return unavailable;
  return { status: "projected", date: shift(day, Number(wait)) };
}

function eligible(entries: Entry[]) {
  const cash = linked(entries, "income");
  const members = linked(entries, "members");
  const car = entries.find(
    (e) =>
      isGoal(e) &&
      e.mode === "purchase" &&
      e.amount === "8000000" &&
      /\be[ -]*60\b/i.test([e.name, e.model].join(" ")),
  );
  return [
    cash?.amount === "10000000" ? cash : undefined,
    car,
    linked(entries, "debt"),
    members?.count === 100000 ? members : undefined,
  ].filter((g): g is Goal => !!g && isGoal(g));
}

function estimates(entries: Entry[], day: string) {
  const goals = eligible(entries);
  const values = new Map<string, Estimate>();
  if (!goals.length) return values;
  const start = day.slice(0, 4) + "-01-01";
  const rows = entries.filter((e) => !e.day || e.day <= day);
  const totals = balance(rows);
  const opening = sum(rows.filter((e) => e.kind === "opening"));
  function estimate(g: Goal): Estimate {
    if (g.mode === "members") {
      const history = memberHistory(rows, day, g);
      const last = history.points.at(-1);
      if (!history.complete || !last) return unavailable;
      const remaining = BigInt(g.count!) - last.total;
      if (remaining <= 0n) return reached;
      // First readings establish stock, including groups added during the year.
      if (!history.points.some((p) => p.day < last.day)) return unavailable;
      return projected(start, day, remaining, last.growth);
    }
    if (g.mode === "debt") {
      if (
        g.expected &&
        BigInt(g.expected) !== sum(rows.filter((e) => e.kind === "legacy"))
      )
        return unavailable;
      if (!totals.debt) return totals.repaid > 0n ? reached : unavailable;
      return projected(start, day, totals.debt, totals.repaid);
    }
    if (totals.purchases.has(g.id)) return reached;
    const remaining = amount(g) - totals.cash;
    if (remaining <= 0n)
      return g.mode === "purchase" ? { status: "funded" } : reached;
    if (rows.some((e) => e.kind === "loan" && !e.day)) return unavailable;
    return projected(start, day, remaining, totals.cash - opening);
  }
  for (const g of goals) values.set(g.id, estimate(g));
  return values;
}

export function improvement(
  previous: string,
  current: string,
  day: string,
  close: string,
) {
  // Compare both dates from today. If the previous ETA has already passed,
  // the previous close still provides a common origin and a positive denominator.
  const origin = previous > day ? day : close;
  const oldDays = elapsed(origin, previous);
  if (!oldDays) return;
  return ((oldDays - elapsed(origin, current)) * 100) / oldDays;
}

export function forecasts(
  year: number,
  today: string,
  entries: Entry[],
  atClose: (day: string) => Entry[],
): Forecast[] {
  if (today < year + "-01-01") return [];
  const day = today > year + "-12-31" ? year + "-12-31" : today;
  const close = shift(day.slice(0, 7) + "-01", -1);
  let previous: Map<string, Estimate> | undefined;
  return [...estimates(entries, day)].map(([id, value]) => {
    if (!value.date || close < year + "-01-01") return { id, ...value };
    previous ??= estimates(atClose(close), close);
    const old = previous.get(id)?.date;
    return {
      id,
      ...value,
      change: old ? improvement(old, value.date, day, close) : undefined,
    };
  });
}
