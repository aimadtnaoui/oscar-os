import {
  amount,
  byDay,
  goalEntries,
  type Goal,
  type Entry,
  type Book,
} from "./model.js";
import type { Movement } from "./money.js";
import { shift } from "../discipline.js";
import { annualRange } from "../monthly.js";

// Only emit a closing total after every group has a recorded reading.
export function memberships(groups: Entry[], readings: Entry[]) {
  const ids = new Set(groups.map((g) => g.id)),
    latest = new Map<string, bigint>(),
    values = new Map<string, bigint>();
  let total = 0n;
  for (const row of readings) {
    if (!ids.has(row.ref!)) continue;
    const count = BigInt(row.count!);
    total += count - (latest.get(row.ref!) ?? 0n);
    latest.set(row.ref!, count);
    if (latest.size === ids.size) values.set(row.day!, total);
  }
  return Array.from(values, ([day, value]) => ({ day, value: String(value) }));
}

// One observed close per day, using the same effective book and ledger as progress.
export function observations(
  g: Goal,
  b: Book,
  rows: Entry[],
  ledger: Movement[],
) {
  const points = new Map<string, bigint>();
  let value = 0n;
  if (g.mode === "income") {
    if (ledger.some((m) => m.entry.kind === "loan" && !m.entry.day)) return;
    for (const m of ledger)
      if (
        m.entry.day?.startsWith(b.year + "-") &&
        m.entry.day <= b.today &&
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
    return memberships(
      rows.filter((e) => e.kind === "group"),
      rows
        .filter((e) => e.kind === "reading" && e.day && e.day <= b.today)
        .sort(byDay),
    );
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
  return Array.from(points, ([day, value]) => ({ day, value: String(value) }));
}

export function annualSeries(g: Goal, book: Book, ledger: Movement[]) {
  const { start, end } = annualRange(g, book.year);
  // Task deadlines are not completion dates. Only quantitative goals with
  // a dated source can have a pace chart, even before the first observation.
  if (
    ![
      "income",
      "debt",
      "purchase",
      "support",
      "members",
      "collection",
      "platforms",
      "team",
    ].includes(g.mode)
  )
    return;
  const points = observations(
    g,
    book,
    goalEntries(book.entries, g),
    ledger,
  )?.filter((p) => p.day >= start && p.day <= end && p.day <= book.today);
  return { start, end, points: points ?? [] };
}
