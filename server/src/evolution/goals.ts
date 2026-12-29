import {
  amount,
  byDay,
  goalEntries,
  isGoal,
  rate,
  type Goal,
  type Book,
  type Entry,
} from "../../../shared/annual/model.js";
import { balance } from "../../../shared/annual/money.js";
import { progress } from "../../../shared/annual/progress.js";
import { coverage } from "../../../shared/annual/dashboard.js";
import type { GoalRow, Series } from "../../../shared/evolution.js";
import { line, point, type Sources } from "./core.js";
import { totals as memberships } from "./observations.js";
import { shift } from "../../../shared/discipline.js";
import { includes } from "./periods.js";

export function completed(book: Book) {
  const totals = balance(book.entries),
    goals = book.entries.filter(isGoal);
  return goals.length
    ? goals.filter((g) => progress(g, book, totals).done).length
    : null;
}
function trajectory(
  g: Goal,
  b: Book,
  rows: Entry[],
  p: ReturnType<typeof progress>,
  ledger: ReturnType<typeof balance>["ledger"],
): Series | undefined {
  if (p.unit === "text") return;
  const unit =
    p.unit === "money" ? "mad" : g.mode === "members" ? "members" : "count";
  const points = new Map<string, bigint>();
  let value = 0n;
  if (g.mode === "income") {
    if (ledger.some((m) => m.entry.kind === "loan" && !m.entry.day)) return;
    for (const m of ledger)
      if (
        m.entry.day?.startsWith(String(b.year)) &&
        (m.delta || m.entry.kind === "opening")
      )
        points.set(m.entry.day!, m.cash);
  } else if (g.mode === "team") {
    const changes = new Map<string, bigint>();
    const change = (day: string, n: bigint) => {
      if (day <= b.today && day.startsWith(b.year + "-"))
        changes.set(day, (changes.get(day) ?? 0n) + n);
    };
    for (const row of rows.filter((e) => e.kind === "staff")) {
      change(row.day!, 1n);
      if (row.end && row.end < b.year + "-12-31")
        change(shift(row.end, 1), -1n);
    }
    for (const day of [...changes.keys()].sort()) {
      value += changes.get(day)!;
      points.set(day, value);
    }
  } else if (g.mode === "members") {
    return {
      ...line(
        g.name,
        memberships(
          rows.filter((e) => e.kind === "group"),
          rows.filter((e) => e.kind === "reading").sort(byDay),
        ),
        p.value,
      ),
      unit,
    };
  } else {
    // Task deadlines are not completion dates.
    for (const e of rows.filter((e) => e.day && e.day <= b.today).sort(byDay)) {
      switch (e.kind) {
        case "pay":
        case "aid":
        case "reserve":
          value += amount(e);
          break;
        case "release":
          value -= amount(e);
          break;
        case "buy":
          value = amount(e);
          break;
        case "item":
        case "platform":
          value++;
          break;
        default:
          continue;
      }
      points.set(e.day!, value);
    }
  }
  return {
    ...line(
      g.name,
      Array.from(points, ([day, n]) => point(day, n)),
      p.value,
    ),
    unit,
  };
}
export function goalMetrics({ books, result, window: w }: Sources) {
  const book = books.at(-1)!;
  const totals = balance(book.entries);
  const goals = book.entries.filter(isGoal);
  const events: NonNullable<typeof result.events> = [];
  const summaries: GoalRow[] = [];
  for (const g of goals) {
    const p = progress(g, book, totals);
    const rows = goalEntries(book.entries, g);
    const event =
      g.mode === "purchase"
        ? rows.find((e) => e.kind === "buy")
        : g.mode === "event"
          ? rows.find((e) => e.kind === "occurred")
          : undefined;
    if (p.done && event?.day && includes(w, event.day))
      events.push({ day: event.day, label: g.name });
    const started =
      p.value !== 0n ||
      g.mode === "clean" ||
      rows.some((e) =>
        e.kind === "task"
          ? e.done
          : e.kind !== "opening" &&
            e.kind !== "legacy" &&
            (!e.day || e.day <= w.end),
      );
    const detail = [p.label, p.percent === null ? "" : p.percent + "%"];
    if (g.mode === "purchase" && !p.done && p.target)
      detail.push(
        "تغطية الرصيد " +
          coverage(totals.cash, p.target).percent +
          "% · لم يتم الشراء",
      );
    const series = trajectory(g, book, rows, p, totals.ledger);
    summaries.push({
      id: g.id,
      name: g.name,
      status: p.done ? "مكتمل" : started ? "قيد الإنجاز" : "لم يبدأ",
      detail: detail.filter(Boolean).join(" · "),
      ...(series ? { series } : {}),
    });
  }
  result.goals = summaries;
  result.events = events.sort((a, b) => a.day.localeCompare(b.day));
  if (events.length) {
    result.lines.completed = [
      line(
        "إنجازات مؤرخة",
        w.buckets.map((b) =>
          point(b.end, events.filter((e) => includes(b, e.day)).length),
        ),
        events.length,
      ),
    ];
  }
  if (
    goals.length &&
    goals.every((g) => g.mode === "purchase" || g.mode === "event") &&
    events.length
  ) {
    const dates = [...new Set(events.map((e) => e.day))];
    result.lines.overall = [
      line(
        "نسبة الأهداف المحققة",
        dates.map((d) =>
          point(
            d,
            rate(
              BigInt(events.filter((e) => e.day <= d).length),
              BigInt(goals.length),
            ),
          ),
        ),
        rate(BigInt(events.length), BigInt(goals.length)),
      ),
    ];
  }
  result.notes = {
    overall:
      "يتطلب المنحنى تواريخ إنجاز صريحة لأهداف قابلة للعدّ، ولا يُحسب بمتوسط نسب مختلفة.",
    completed: "يُحتسب الشراء أو وقوع المناسبة بتاريخ التأكيد المسجّل فقط.",
    milestones: "الشراء والمناسبات المؤكدة فقط. مواعيد المهام لا تثبت إنجازها.",
  };
}
