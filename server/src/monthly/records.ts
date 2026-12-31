import { balance } from "../../../shared/annual/money.js";
import { type Entry } from "../../../shared/annual/model.js";
import {
  achievements,
  memberHistory,
} from "../../../shared/annual/milestones.js";
import {
  editable,
  status,
  shift,
  weekday,
  type Habit,
} from "../../../shared/discipline.js";
import { monthEnd } from "../../../shared/monthly.js";

export function personalRecords(
  entries: Entry[],
  habits: Habit[],
  year: number,
  today: string,
) {
  const ledger = balance(entries).ledger;
  const members = memberHistory(entries, today);
  const awards = achievements(entries, today, year, ledger, members);
  const best = new Map<
    string,
    {
      title: string;
      date: string;
      value: string;
      unit: "mad" | "count" | "percent";
    }
  >();
  function offer(
    title: string,
    date: string,
    v: bigint,
    unit: "mad" | "count" | "percent" = "mad",
  ) {
    const old = best.get(title);
    if (!old || BigInt(old.value) < v)
      best.set(title, { title, date, value: String(v), unit });
  }
  const daily = new Map<string, bigint>(),
    earned = new Map<string, bigint>(),
    net = new Map<string, bigint>();
  const certain = !entries.some((e) => e.kind === "loan" && !e.day);
  for (const { entry: e, delta, cash } of ledger) {
    if (!e.day?.startsWith(year + "-") || e.day > today) continue;
    const m = e.day.slice(0, 7);
    if (certain && (delta || e.kind === "opening"))
      offer("أعلى رصيد نقدي", e.day, cash);
    if (delta && e.kind !== "opening") net.set(m, (net.get(m) ?? 0n) + delta);
    if (e.kind === "earned") {
      daily.set(e.day, (daily.get(e.day) ?? 0n) + delta);
      earned.set(m, (earned.get(m) ?? 0n) + delta);
    }
  }
  for (const [day, v] of daily) offer("أفضل يوم للدخل", day, v);
  for (const [m, v] of earned) offer("أفضل شهر للدخل", m, v);
  for (const [m, v] of net) offer("أفضل شهر لصافي الادخار", m, v);
  let prior: bigint | undefined;
  const growth = new Map<string, bigint>();
  for (const p of members.points) {
    offer("أعلى عدد أعضاء", p.day, p.total, "count");
    const m = p.day.slice(0, 7);
    if (p.observedChange && prior !== undefined)
      growth.set(m, (growth.get(m) ?? 0n) + p.growth - prior);
    prior = p.growth;
  }
  for (const [m, v] of growth) offer("أفضل شهر لنمو الأعضاء", m, v, "count");
  const buckets = new Map<string, { done: number; total: number }>();
  const start = year + "-01-01";
  if (habits.length)
    for (
      let day = start;
      day <= today && day.slice(0, 4) === String(year);
      day = shift(day, 1)
    ) {
      const monday = shift(day, -weekday(day));
      const keys = [day.slice(0, 7), monday];
      for (const h of habits) {
        const s = status(h, day, today);
        if (!editable(s)) continue;
        for (const k of keys) {
          const bucket = buckets.get(k) ?? { done: 0, total: 0 };
          bucket.total++;
          if (s === "done") bucket.done++;
          buckets.set(k, bucket);
        }
      }
    }
  for (const [k, b] of buckets) {
    const week = k.length === 10;
    const end = week ? shift(k, 6) : monthEnd(k);
    if (end >= today || k < String(year) || !end.startsWith(String(year)))
      continue;
    offer(
      week ? "أفضل أسبوع للانضباط" : "أفضل شهر للانضباط",
      k,
      BigInt(Math.round((10000 * b.done) / b.total)),
      "percent",
    );
  }
  return { year, best: [...best.values()], awards };
}
