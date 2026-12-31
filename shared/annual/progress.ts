import {
  amount,
  byDay,
  goalEntries,
  rate,
  type Book,
  type Goal,
  type Entry,
} from "./model.js";
import { achievements, linked } from "./milestones.js";
import { balance, sum } from "./money.js";

export const last = (rows: Entry[], id: string, kind: "reading" | "measure") =>
  rows
    .filter((e) => e.kind === kind && e.ref === id)
    .sort(byDay)
    .at(-1);
export function metricRate(metric: Entry, current?: Entry) {
  const start = BigInt(metric.baseline!),
    end = BigInt(metric.value!),
    now = BigInt(current?.value ?? metric.baseline!);
  return end > start
    ? rate(now - start, end - start)
    : rate(start - now, start - end);
}
export function elapsed(start: string, today: string) {
  return Math.max(0, (Date.parse(today) - Date.parse(start)) / 86400000);
}
export function progress(g: Goal, b: Book, totals = balance(b.entries)) {
  const rows = goalEntries(b.entries, g);
  const of = (kind: Entry["kind"]) => rows.filter((e) => e.kind === kind);
  const amountGoal = amount(g);
  let value = 0n,
    target = BigInt(g.count ?? 0),
    unit: "money" | "count" | "text" = "count",
    label = "",
    done = false,
    blocked = false;
  const start = b.year + "-01-01";
  let percent: number | null = null;
  switch (g.mode) {
    case "income":
    case "purchase":
    case "debt":
    case "support": {
      unit = "money";
      target = amountGoal;
      if (g.mode === "income") value = totals.cash;
      if (g.mode === "support") value = sum(of("aid"));
      if (g.mode === "debt") {
        value = totals.repaid;
        target = value + totals.debt;
      }
      if (g.mode === "purchase") {
        done = totals.purchases.has(g.id);
        value = done ? sum(of("buy")) : (totals.reserved.get(g.id) ?? 0n);
        label = done
          ? "تم الشراء"
          : target && value >= target
            ? "الميزانية مكتملة"
            : "قيد الادخار";
      } else done = target > 0n && value >= target;
      percent = rate(value, target);
      if (
        g.mode === "debt" &&
        g.expected &&
        BigInt(g.expected) !== sum(of("legacy"))
      ) {
        done = false;
        percent = null;
        label = "راجع مجموع الديون السابقة";
      }
      break;
    }
    case "clean": {
      unit = "text";
      if (of("loan").some((e) => !e.day)) {
        blocked = true;
        label = "اقتراض مسجّل دون تاريخ";
        break;
      }
      const recent = of("loan").sort(byDay).at(-1)?.day;
      blocked = !!recent;
      done = !blocked && b.today > b.year + "-12-31";
      const until = b.today > b.year + "-12-31" ? b.year + "-12-31" : b.today;
      label =
        b.today < start
          ? "لم تبدأ السنة"
          : elapsed(recent ?? start, until) +
            (recent ? 0 : 1) +
            " يوم دون اقتراض";
      break;
    }
    case "event":
      unit = "text";
      done = of("occurred").length > 0;
      label = done ? "تمّت المناسبة" : g.month!;
      break;
    case "body":
    case "care":
    case "setup":
    case "wish":
      unit = "text";
      label =
        g.mode === "body"
          ? of("metric").length + " مؤشرات"
          : g.mode === "care"
            ? of("routine").length + " عادات"
            : of("item").length + " مشتريات";
      break;
    default: {
      if (g.mode === "steps") {
        target = BigInt(of("task").length);
        value = BigInt(of("task").filter((e) => e.done).length);
      }
      if (g.mode === "members") {
        const readings = of("group").map((group) =>
          last(rows, group.id, "reading"),
        );
        value = readings.reduce((sum, r) => sum + BigInt(r?.count ?? 0), 0n);
        if (!readings.length || readings.some((r) => !r)) {
          unit = "text";
          label = "بانتظار قراءات المجموعات";
          break;
        }
      }
      if (g.mode === "collection") value = BigInt(of("item").length);
      if (g.mode === "platforms") value = BigInt(of("platform").length);
      if (g.mode === "team") {
        // Closing a year freezes its headcount at the last day of that year.
        const asOf = b.today > b.year + "-12-31" ? b.year + "-12-31" : b.today;
        value = BigInt(
          of("staff").filter((e) => e.day! <= asOf && (!e.end || e.end >= asOf))
            .length,
        );
      }
      percent = rate(value, target);
      done = target > 0n && value >= target;
    }
  }
  if (
    ((g.mode === "income" && target === 10000000n) ||
      (g.mode === "members" && target === 100000n)) &&
    linked(b.entries, g.mode)?.id === g.id
  ) {
    const kind = g.mode === "income" ? "net" : "growth";
    if (
      achievements(b.entries, b.today, b.year, totals.ledger).some(
        (a) => a.kind === kind,
      )
    ) {
      done = true;
      if (value < target) label = "تحقق المستوى الأول";
    }
  }
  if (!done && g.month && g.month < b.today.slice(0, 7)) blocked = true;
  return {
    value,
    target,
    remaining: target > value ? target - value : 0n,
    percent,
    unit,
    label,
    done,
    blocked,
  };
}
