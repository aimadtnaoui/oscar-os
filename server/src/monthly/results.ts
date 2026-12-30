import { outflows, rate, type Entry } from "../../../shared/annual/model.js";
import { balance } from "../../../shared/annual/money.js";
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

// All values (including counts) use fixed hundredths. No opening stock or
// historical undated loan is evidence of activity in a particular month.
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
  };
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
    if (outflows.includes(e.kind)) expenses -= delta;
  }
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
  }
  const series: MonthlyFrame["series"] = {};
  for (const g of plan.goals) {
    const increments = g.source === "manual" ? list() : daily[g.source];
    for (const log of g.logs) {
      const i = +log.day.slice(-2) - 1;
      if (log.day.startsWith(month) && log.day <= today)
        increments[i] = increments[i]! + BigInt(log.value);
    }
    let sum = 0n;
    const values = increments.map((n) => String((sum += n)));
    const percent = rate(sum, BigInt(g.target))!;
    if (percent === 100) completed++;
    series[g.id] = { values, value: String(sum), percent };
  }
  return {
    series,
    completed,
    earned: String(daily.earned.reduce((s, n) => s + n, 0n)),
    expenses: String(expenses),
    discipline: ratio(done, total).percent,
  };
}
