import { anchor, shift } from "../discipline.js";
import {
  amount,
  byDay,
  isGoal,
  rate,
  type Book,
  type Entry,
  type Goal,
} from "./model.js";
import { balance, obligations, sum } from "./money.js";
import { progress } from "./progress.js";
import { report } from "./reports.js";

export function pinnedGoals({ entries, pins }: Book) {
  const goals = entries.filter(isGoal);
  if (pins !== undefined) {
    const byId = new Map(goals.map((g) => [g.id, g]));
    return pins.flatMap((id) => byId.get(id) ?? []);
  }
  const car =
    goals.find(
      (g) =>
        g.mode === "purchase" &&
        /\be\s*60\b/i.test([g.name, g.model].join(" ")),
    ) ?? goals.find((g) => g.art === "car");
  return car ? [car] : [];
}

// Cash coverage is not an allocation and never changes purchase completion.
export function coverage(cash: bigint, target: bigint) {
  const remaining = target > cash ? target - cash : 0n;
  const percent =
    target <= 0n
      ? null
      : cash <= 0n
        ? 0
        : cash >= target
          ? 100
          : Math.min(
              99.99,
              Number((cash * 10000n + target / 2n) / target) / 100,
            );
  return { remaining, percent };
}

export function overview(book: Book, totals = balance(book.entries)) {
  const goal = book.entries.find((g) => isGoal(g) && g.mode === "income");
  const target = goal ? amount(goal) : 0n;
  const month = anchor(book.year, book.today).slice(0, 7);
  const flow = report(totals.ledger, month, target, book.today);
  return {
    totals,
    month,
    earned: sum(flow.earned),
    spent: sum(flow.expenses),
    target,
    percent: rate(totals.cash, target),
    remaining: coverage(totals.cash, target).remaining,
  };
}

// End-of-day readings only. Never backfill a group before its first measurement.
export function memberships(entries: Entry[], goal: Goal, month: string) {
  const rows = entries.filter((e) => e.goal === goal.id);
  const groups = rows.filter((e) => e.kind === "group");
  const readings = rows.filter((e) => e.kind === "reading").sort(byDay);
  const start = month + "-01";
  const current = new Map<string, bigint>();
  const baseline = new Map<string, bigint>();
  const first = new Map<string, Entry>();
  const points: { day: string; value: bigint }[] = [];
  let total = 0n;
  const record = (day: string) => {
    if (!groups.length || current.size !== groups.length) return;
    if (points.at(-1)?.day === day) points.pop();
    points.push({ day, value: total });
  };
  for (const e of readings) {
    const id = e.ref!,
      day = e.day!,
      value = BigInt(e.count!);
    if (day < start) baseline.set(id, value);
    else if (!day.startsWith(month)) break;
    else if (!first.has(id) || first.get(id)?.day === day) first.set(id, e);
    total += value - (current.get(id) ?? 0n);
    current.set(id, value);
    record(day < start ? start : day);
  }
  const list = groups.map((group) => {
    const initial = first.get(group.id);
    const partial =
      !baseline.has(group.id) &&
      initial &&
      readings.some((r) => r.ref === group.id && r.day! > initial.day!);
    const value = current.get(group.id),
      before =
        baseline.get(group.id) ??
        (partial ? BigInt(initial.count!) : undefined);
    return {
      group,
      value,
      from: partial ? initial.day : undefined,
      growth:
        before === undefined || value === undefined ? null : value - before,
    };
  });
  const complete = groups.length > 0 && current.size === groups.length;
  const partial =
    complete && baseline.size !== groups.length && points.length > 1;
  const growth = partial
    ? total - points[0]!.value
    : complete && baseline.size === groups.length
      ? total - [...baseline.values()].reduce((a, b) => a + b, 0n)
      : null;
  return {
    list,
    points,
    total: complete ? total : null,
    growth,
    from: partial ? points[0]!.day : undefined,
  };
}

export function nextSession(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const end = new Date(Date.UTC(year!, month! + 3, 0));
  end.setUTCDate(Math.min(date!, end.getUTCDate()));
  return end.toISOString().split("T")[0]!;
}

type Alert = {
  kind:
    | "salary"
    | "commitment"
    | "debt"
    | "negative"
    | "appointment"
    | "goal"
    | "treatment";
  label: string;
  date: string;
  overdue: boolean;
  value?: bigint;
};
export function reminders(book: Book, totals = balance(book.entries)) {
  const { today, entries, year } = book;
  if (!today.startsWith(year + "-")) return [];
  const upcoming = shift(today, 7);
  const list: Alert[] = [];
  if (totals.cash < 0n)
    list.push({
      kind: "negative",
      label: "الرصيد النقدي سالب",
      date: "",
      overdue: true,
      value: totals.cash,
    });
  const { open, salaries } = obligations(entries, year);
  for (const s of salaries)
    if (s.left > 0n && s.due <= upcoming)
      list.push({
        kind: "salary",
        label: "راتب " + s.staff.name + " · " + s.month,
        date: s.due,
        overdue: s.due < today,
        value: s.left,
      });
  for (const e of open)
    if (e.day! <= upcoming)
      list.push({
        kind: "commitment",
        label: e.name!,
        date: e.day!,
        overdue: e.day! < today,
        value: amount(e),
      });
  for (const e of entries) {
    const left = totals.loans.get(e.id);
    if (left && e.deadline && e.deadline <= upcoming)
      list.push({
        kind: "debt",
        label: "دين · " + e.name,
        date: e.deadline,
        overdue: e.deadline < today,
        value: left,
      });
  }
  for (const g of entries.filter(isGoal)) {
    const date = g.deadline ?? g.month;
    if (
      date &&
      (g.deadline
        ? date <= upcoming
        : date >= today.slice(0, 7) && date <= upcoming.slice(0, 7)) &&
      !progress(g, book, totals).done
    )
      list.push({
        kind: g.mode === "event" ? "appointment" : "goal",
        label: g.name,
        date,
        overdue: !!g.deadline && date < today,
      });
    const rows = entries.filter((e) => e.goal === g.id);
    for (const e of rows)
      if (e.kind === "task" && !e.done && e.day && e.day <= upcoming)
        list.push({
          kind: "appointment",
          label: e.name!,
          date: e.day,
          overdue: e.day < today,
        });
    if (g.mode === "care") {
      const latest = rows
        .filter((e) => e.kind === "treatment")
        .sort(byDay)
        .at(-1);
      if (latest) {
        const date = nextSession(latest.day!);
        if (date <= upcoming)
          list.push({
            kind: "treatment",
            label: "جلسة بروتين الشعر",
            date,
            overdue: date < today,
          });
      }
    }
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}
