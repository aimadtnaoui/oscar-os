import { byDay, isGoal, type Entry, type Goal } from "./model.js";
import { balance, type Movement } from "./money.js";

export const levels = [100000, 150000, 200000] as const;
export type Award = {
  key: string;
  kind: "net" | "growth" | "pay";
  level: number;
  day: string;
  value: string;
};
export type Reading = {
  day: string;
  total: bigint;
  growth: bigint;
  observedChange: boolean;
};
export function linked(entries: Entry[], mode: Goal["mode"]) {
  const candidates = entries.filter(isGoal).filter((g) => g.mode === mode);
  return (
    candidates.find((g) =>
      mode === "income"
        ? g.amount === "10000000"
        : mode === "members" && g.count === 100000,
    ) ?? candidates[0]
  );
}

// For each group its first recorded count is stock, never a gain. A later
// addition to the group list cannot rewrite past complete observations.
export function memberHistory(
  entries: Entry[],
  today: string,
  goal = linked(entries, "members"),
) {
  const rows = goal ? entries.filter((e) => e.goal === goal.id) : [];
  const groups = rows.filter((e) => e.kind === "group");
  const ids = new Set(groups.map((g) => g.id));
  const counts = new Map<string, bigint>(),
    points: Reading[] = [];
  let total = 0n,
    baseline = 0n;
  for (const e of rows
    .filter(
      (e) => e.kind === "reading" && e.day && e.day <= today && ids.has(e.ref!),
    )
    .sort(byDay)) {
    const next = BigInt(e.count!),
      old = counts.get(e.ref!);
    if (old === undefined) baseline += next;
    total += next - (old ?? 0n);
    counts.set(e.ref!, next);
    points.push({
      day: e.day!,
      total,
      growth: total - baseline,
      observedChange: old !== undefined,
    });
  }
  return {
    points,
    baseline: counts.size ? baseline : null,
    complete: groups.length > 0 && counts.size === groups.length,
  };
}

export function achievements(
  entries: Entry[],
  today: string,
  year: number,
  ledger: Movement[] = balance(entries).ledger,
  members = memberHistory(entries, today),
) {
  const events: Award[] = [];
  function record(kind: "net" | "growth", day: string, value: bigint) {
    for (const level of levels) {
      const key = year + ":" + kind + ":" + level;
      if (value >= BigInt(level) * 100n && !events.some((e) => e.key === key))
        events.push({ key, kind, day, value: String(value), level });
    }
  }
  // Distinguish a real later fall from a correction by replaying only effective versions.
  const uncertain = entries.some((e) => e.kind === "loan" && !e.day);
  let repaid = 0n;
  for (const m of ledger) {
    const e = m.entry;
    if (!e.day?.startsWith(year + "-") || e.day > today) continue;
    if (!uncertain && (m.delta || e.kind === "opening"))
      record("net", e.day, m.cash);
    if (e.kind === "pay") {
      repaid -= m.delta;
      if (m.debt === 0n) {
        events.push({
          key: year + ":pay:" + e.id,
          kind: "pay",
          day: e.day,
          value: String(repaid),
          level: 0,
        });
        repaid = 0n;
      }
    }
  }
  for (const p of members.points) record("growth", p.day, p.total * 100n);
  return events.sort((a, b) => a.day.localeCompare(b.day));
}
