import {
  amount,
  kinds,
  labelKey,
  outflows,
  rate,
  type Entry,
} from "./model.js";
import type { Movement } from "./money.js";

export function groupAmounts(entries: Entry[]) {
  const groups = new Map<string, { name: string; value: bigint }>();
  for (const e of entries) {
    const name =
      (e.kind === "earned" || e.kind === "gift" ? e.name : e.category) ??
      kinds[e.kind];
    const key = labelKey(name);
    const group = groups.get(key) ?? { name, value: 0n };
    group.value += amount(e);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) =>
    a.value === b.value ? 0 : a.value > b.value ? -1 : 1,
  );
}

// Read closing balances from the complete ledger, never from a filtered subtotal.
export function report(
  ledger: Movement[],
  period: string,
  target: bigint,
  today: string,
) {
  const year = Number(period.slice(0, 4)),
    monthly = period.length === 7;
  const size = monthly
    ? new Date(Date.UTC(year, Number(period.slice(5)), 0)).getUTCDate()
    : 12;
  const days = Array.from(
    { length: size },
    (_, i) => period + "-" + String(i + 1).padStart(2, "0"),
  );
  const points = [];
  let cursor = 0,
    cash = 0n,
    debt = 0n;
  // An undated loan belongs to its year only. Earlier closing stocks are unknown.
  const undated = ledger.some((m) => m.entry.kind === "loan" && !m.entry.day);
  for (const key of days) {
    if (key > today) break;
    const until = monthly ? key : key + "-31";
    while (
      cursor < ledger.length &&
      (ledger[cursor]!.entry.day ?? "") <= until
    ) {
      const row = ledger[cursor++]!;
      cash = row.cash;
      debt = row.debt;
    }
    if (
      undated &&
      key !== today.slice(0, key.length) &&
      !key.endsWith("-12-31") &&
      key !== year + "-12"
    )
      continue;
    points.push({ key, cash, debt, percent: rate(cash, target) });
  }
  const earned: Entry[] = [],
    expenses: Entry[] = [],
    gifts: Entry[] = [];
  let incoming = 0n,
    outgoing = 0n,
    loans = 0n,
    sales = 0n,
    repaid = 0n;
  for (const { entry: e, delta } of ledger) {
    if (
      !delta ||
      e.kind === "opening" ||
      (e.day ? !e.day.startsWith(period) : monthly)
    )
      continue;
    if (delta > 0n) incoming += delta;
    else outgoing -= delta;
    if (outflows.includes(e.kind)) expenses.push(e);
    else if (e.kind === "earned") earned.push(e);
    else if (e.kind === "gift") gifts.push(e);
    else if (e.kind === "sale") sales += delta;
    else if (e.kind === "loan") loans += delta;
    else if (e.kind === "pay") repaid -= delta;
  }
  return {
    earned,
    expenses,
    gifts,
    loans,
    sales,
    repaid,
    incoming,
    outgoing,
    points,
  };
}
