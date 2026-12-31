import { amount, type Entry } from "../../../shared/annual/model.js";
import { balance } from "../../../shared/annual/money.js";
import {
  achievements,
  levels,
  linked,
  memberHistory,
} from "../../../shared/annual/milestones.js";
import {
  coreTitles,
  sourceUnit,
  monthEnd,
  type Core,
  type Targets,
  type MonthlyGoal,
} from "../../../shared/monthly.js";

export const weights = {
  net: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13],
  growth: [3, 4, 5, 6, 7, 8, 8, 9, 9, 10, 11, 12],
  pay: [3, 4, 4, 5, 5, 6, 6, 7, 7, 7, 8, 8],
};
// Values are hundredths throughout, including one member = 100. Carry
// indivisible units and the last centimes into the final instalment.
export function distribute(total: bigint, source: Core, first: number) {
  const remaining = total > 0n ? total : 0n;
  const w = weights[source].slice(first);
  const sum = BigInt(w.reduce((a, b) => a + b, 0));
  let left = remaining;
  return w.map((weight, i) => {
    if (i === w.length - 1) return left;
    const v = ((remaining * BigInt(weight)) / sum / 100n) * 100n;
    left -= v;
    return v;
  });
}
// A rounded zero must never mark an outstanding debt as settled.
function installment(remaining: bigint, kind: Core, i: number) {
  const scheduled = distribute(remaining, kind, i)[0]!;
  return (
    scheduled || (remaining > 0n ? (remaining < 100n ? remaining : 100n) : 0n)
  );
}
export function targetsFor(month: string, today: string, entries: Entry[]) {
  const year = Number(month.slice(0, 4)),
    i = Number(month.slice(5)) - 1,
    start = month + "-01";
  const end = monthEnd(month) < today ? monthEnd(month) : today;
  const { ledger } = balance(entries);
  const history = memberHistory(entries, end);
  const awards = achievements(entries, end, year, ledger, history);
  const targets = {} as Targets;
  for (const kind of ["net", "growth"] as const) {
    const prior = awards.filter((a) => a.kind === kind && a.day < start);
    const level = levels[prior.length];
    // Opening stock can be split over several groups. Never count their
    // initial readings as additions, including readings taken on the same day.
    const openingMembers = history.points.findLast(
      (p) => !p.observedChange && p.day.startsWith(year + "-01"),
    );
    const first = openingMembers ?? history.points[0];
    const opening =
      kind === "net"
        ? BigInt(entries.find((e) => e.kind === "opening")?.amount ?? "0")
        : first
          ? (first.total - first.growth) * 100n
          : null;
    const current =
      kind === "net"
        ? ledger
            .filter(
              (m) =>
                m.entry.kind !== "opening" &&
                m.entry.day &&
                m.entry.day < start,
            )
            .reduce((sum, m) => sum + m.delta, opening ?? 0n)
        : (history.points.findLast((p) => p.day < start)?.total ??
            (first ? first.total - first.growth : 0n)) * 100n;
    // Until a baseline is documented, show only the owner's nominal schedule.
    const original =
      opening === null
        ? BigInt(weights[kind][i]!) * 100000n
        : distribute(10000000n - opening, kind, 0)[i]!;
    const adjusted =
      opening === null
        ? original
        : level
          ? installment(BigInt(level) * 100n - current, kind, i)
          : 0n;
    targets[kind] = {
      original: String(original),
      adjusted: String(adjusted),
      level: level ?? 200000,
    };
  }
  const original = entries
    .filter((e) => e.kind === "legacy")
    .reduce((s, e) => s + amount(e), 0n);
  const loans = new Map<string, bigint>();
  let due = 0n,
    remaining = 0n,
    paid = 0n;
  for (const { entry: e } of ledger) {
    if (e.kind === "legacy" || (e.kind === "loan" && (!e.day || e.day <= end)))
      loans.set(e.id, amount(e));
    if (e.kind === "pay" && e.day && e.day <= end) {
      if (e.day < start) loans.set(e.ref!, loans.get(e.ref!)! - amount(e));
      else paid += amount(e);
    }
  }
  for (const e of entries) {
    const left = loans.get(e.id);
    if (!left) continue;
    remaining += left;
    if (e.deadline && e.deadline <= monthEnd(month)) due += left;
  }
  const share = installment(remaining, "pay", i);
  targets.pay = {
    original: String(distribute(original, "pay", 0)[i]!),
    adjusted: String(due > share ? due : share),
  };
  const core: MonthlyGoal[] = (["net", "growth", "pay"] as const).map(
    (source) => ({
      id: "core-" + source,
      source,
      title: coreTitles[source],
      target: targets[source].adjusted,
      annual:
        linked(
          entries,
          source === "net"
            ? "income"
            : source === "growth"
              ? "members"
              : "debt",
        )?.id ?? null,
      logs: [],
      unit: sourceUnit(source),
    }),
  );
  const future = start > today;
  const undated = entries.some((e) => e.kind === "loan" && !e.day);
  const current = {
    net:
      future || (undated && end < today)
        ? null
        : String(
            ledger.findLast((m) => !m.entry.day || m.entry.day <= end)?.cash ??
              0n,
          ),
    growth:
      future || !history.complete
        ? null
        : String(history.points.at(-1)!.total * 100n),
  };
  return { core, targets, awards, current, debt: String(remaining - paid) };
}
