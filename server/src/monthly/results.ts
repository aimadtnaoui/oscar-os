import { outflows, rate, type Entry } from "../../../shared/annual/model.js";
import { balance } from "../../../shared/annual/money.js";
import { memberHistory } from "../../../shared/annual/milestones.js";
import {
  editable,
  status,
  rate as ratio,
  type Habit,
} from "../../../shared/discipline.js";
import {
  monthEnd,
  type Plan,
  type MonthlyFrame,
} from "../../../shared/monthly.js";

export function results(
  month: string,
  today: string,
  plan: Plan,
  entries: Entry[],
  habits: Habit[],
) {
  const end = monthEnd(month);
  const length =
    today < month + "-01" ? 0 : Number((today < end ? today : end).slice(-2));
  const list = () => Array<bigint>(length).fill(0n);
  const daily = {
    earned: list(),
    net: list(),
    pay: list(),
    aid: list(),
    habits: list(),
    expenses: list(),
    clean: list(),
    hair: list(),
    discipline: list(),
    growth: list(),
  };
  const membership = memberHistory(entries, today);
  const baseline = membership.points.findLast((p) => p.day < month + "-01");
  const recorded = new Map<number, bigint>();
  for (const p of membership.points) {
    if (!p.day.startsWith(month)) continue;
    if (p.observedChange)
      recorded.set(
        +p.day.slice(-2),
        100n * (p.growth - (baseline?.growth ?? 0n)),
      );
  }
  const undated = entries.some((e) => e.kind === "loan" && !e.day);
  for (const e of entries) {
    if (!e.day?.startsWith(month) || e.day > today) continue;
    const day = +e.day.slice(-2) - 1;
    if (e.kind === "loan") daily.clean[day] = daily.clean[day]! + 100n;
    if (e.kind === "treatment") daily.hair[day] = daily.hair[day]! + 100n;
  }
  let expenses = 0n,
    total = 0,
    done = 0,
    completed = 0;
  for (const { entry: e, delta } of balance(entries).ledger) {
    if (
      !e.day?.startsWith(month) ||
      e.day > today ||
      e.kind === "opening" ||
      !delta
    )
      continue;
    const i = Number(e.day.slice(-2)) - 1;
    daily.net[i] = daily.net[i]! + delta;
    if (e.kind === "earned") daily.earned[i] = daily.earned[i]! + delta;
    if (e.kind === "pay" || e.kind === "aid")
      daily[e.kind][i] = daily[e.kind][i]! - delta;
    if (outflows.includes(e.kind)) {
      expenses -= delta;
      daily.expenses[i] = daily.expenses[i]! - delta;
    }
  }
  const met: boolean[] = [];
  for (let i = 0; i < length; i++) {
    const day = month + "-" + String(i + 1).padStart(2, "0");
    for (const h of habits) {
      const state = status(h, day, today);
      if (editable(state)) total++;
      if (state === "done") {
        done++;
        daily.habits[i] = daily.habits[i]! + 100n;
      }
    }
    daily.discipline[i] = total
      ? BigInt(Math.floor((done * 10000) / total))
      : 0n;
    met.push(total > 0);
  }
  const series: MonthlyFrame["series"] = {};
  const achieved = Array<number>(length).fill(0);
  for (const g of plan.goals) {
    const source = g.source;
    const increments =
      source === "manual" || source === "check"
        ? list()
        : daily[source === "ceiling" ? "expenses" : source];
    for (const log of g.logs) {
      const i = +log.day.slice(-2) - 1;
      if (log.day.startsWith(month) && log.day <= today)
        increments[i] = increments[i]! + BigInt(log.value);
    }
    let sum = 0n,
      reached = false,
      unknown = false,
      ok = false;
    const values: string[] = [],
      days: number[] = [];
    const target = BigInt(g.target);
    const condition = source === "clean" || source === "ceiling";
    const finalOnly = condition || source === "discipline";
    for (let i = 0; i < length; i++) {
      if (source === "growth") sum = recorded.get(i + 1) ?? sum;
      else if (source === "discipline") sum = daily.discipline[i]!;
      else sum += increments[i]!;
      unknown =
        source === "growth"
          ? !days.length && !recorded.has(i + 1)
          : source === "discipline"
            ? !met[i]
            : source === "clean" && undated && sum === 0n;
      if (!unknown && (source !== "growth" || recorded.has(i + 1))) {
        values.push(String(sum));
        days.push(i + 1);
      }
      ok =
        !unknown &&
        (source === "clean"
          ? sum === 0n
          : source === "ceiling"
            ? sum <= target
            : sum >= target);
      reached =
        ok &&
        (!finalOnly ||
          (month + "-" + String(i + 1).padStart(2, "0") < today &&
            i + 1 === Number(end.slice(-2))));
      if (reached) achieved[i] = achieved[i]! + 1;
    }
    const percent =
      condition || target === 0n
        ? ok
          ? 100
          : 0
        : sum > target
          ? Number((sum * 1000n) / target) / 10
          : (rate(sum, target) ?? 0);
    if (reached) completed++;
    series[g.id] = {
      values,
      days,
      value: String(sum),
      percent,
      done: reached,
      unknown,
      pending: finalOnly && today <= end,
      closed: condition && ok,
    };
  }
  return {
    series,
    achieved,
    completed,
    earned: String(daily.earned.reduce((s, n) => s + n, 0n)),
    expenses: String(expenses),
    discipline: ratio(done, total).percent,
  };
}
