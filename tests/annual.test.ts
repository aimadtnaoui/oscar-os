import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  rate,
  toUnits,
  type Entry,
  type Kind,
  type Book,
  type Goal,
} from "../shared/annual/model";
import { balance, payslips, obligations } from "../shared/annual/money";
import { validate } from "../shared/annual/validate";
import { metricRate, progress } from "../shared/annual/progress";

const today = "2027-05-03";
const make = (kind: Kind, fields: Partial<Entry> = {}): Entry => ({
  kind,
  id: randomUUID(),
  ...fields,
});
const payment = (kind: Kind, amount: string, fields: Partial<Entry> = {}) =>
  make(kind, { amount, day: today, ...fields });
const book = (entries: Entry[]): Book => ({
  year: 2027,
  entries,
  today,
  revision: 0,
  initialized: true,
});
const goal = (mode: Goal["mode"]): Goal => ({
  id: randomUUID(),
  kind: "goal",
  mode,
  area: "life",
  name: "Test",
});

it("converts exact centimes including BIGINT, refuses rounding and caps progress", () => {
  expect(toUnits("0,01")).toBe("1");
  expect(toUnits("90071992547409.93")).toBe("9007199254740993");
  expect(() => toUnits("1.001")).toThrow();
  expect(() => toUnits("-1")).toThrow();
  expect(rate(5n, 0n)).toBeNull();
  expect(rate(11n, 10n)).toBe(100);
  expect(rate(99999n, 100000n)).toBeLessThan(100);
});
it("keeps income, property sales, opening, previous debts, loans and repayment distinct", () => {
  const old = payment("legacy", "500", { day: "2026-01-04" }),
    loan = payment("loan", "100");
  const rows = [
    old,
    loan,
    payment("opening", "190"),
    payment("earned", "400"),
    payment("sale", "200"),
    payment("cost", "70"),
    payment("pay", "100", { ref: loan.id }),
    payment("pay", "130", { ref: old.id }),
  ];
  expect(balance(rows)).toMatchObject({
    cash: 590n,
    free: 590n,
    debt: 370n,
    repaid: 230n,
    spent: 70n,
    earned: 400n,
  });
  expect(progress(goal("clean"), book([old])).blocked).toBe(false);
  expect(progress(goal("clean"), book(rows)).blocked).toBe(true);
  expect(() =>
    balance([...rows, payment("pay", "1", { ref: loan.id })]),
  ).toThrow();
});
it("reserves only available funds, releases the remainder at purchase and preserves earnings", () => {
  const a = goal("purchase"),
    b = goal("purchase");
  a.amount = "120";
  const hold = payment("reserve", "120", { goal: a.id }),
    second = payment("reserve", "31", { goal: b.id });
  const rows = [a, b, payment("earned", "150", { name: "source" }), hold];
  expect(progress(a, book(rows))).toMatchObject({ percent: 100, done: false });
  expect(() => validate([...rows, second], 2027, today, second)).toThrow();
  rows.push(payment("buy", "115", { goal: a.id }));
  expect(progress(a, book(rows)).done).toBe(true);
  expect(balance(rows)).toMatchObject({
    assigned: 0n,
    cash: 35n,
    free: 35n,
    earned: 150n,
  });
  rows.push(payment("cost", "45", { name: "Test" }));
  expect(balance(rows).free).toBe(-10n);
  expect(() => validate([...rows, second], 2027, today, second)).toThrow();
  expect(() =>
    balance([...rows, payment("buy", "1", { goal: a.id })]),
  ).toThrow();
});
it("prorates actual days and salary changes once, including both endpoints and leap February", () => {
  const staff = payment("staff", "31000", {
    day: "2027-01-11",
    end: "2027-02-14",
    due: 31,
  });
  const ref = staff.id;
  const change = payment("wage", "62000", { ref, day: "2027-01-21", due: 31 });
  const rows = [
    staff,
    change,
    payment("advance", "5000", { ref, month: "2027-01" }),
    payment("salary", "27000", { ref, month: "2027-01" }),
    payment("bonus", "1000", { ref }),
  ];
  const slips = payslips(rows, 2027);
  expect(slips).toHaveLength(2);
  expect(slips[0]).toMatchObject({ total: 32000n, advance: 5000n, left: 0n });
  expect(slips[1]).toMatchObject({
    due: "2027-02-28",
    total: 31000n,
    left: 31000n,
  });
  expect(balance(rows).spent).toBe(33000n);
  expect(obligations(rows, 2027).total).toBe(31000n);
  expect(() =>
    payslips(
      [...rows, payment("salary", "1", { ref, month: "2027-01" })],
      2027,
    ),
  ).toThrow();
  expect(
    payslips([{ ...staff, day: "2028-02-01", end: "2028-02-02" }], 2028)[0],
  ).toMatchObject({ total: 2138n, due: "2028-02-29" });
});
it("uses latest readings across groups, tracks increases and decreases independently", () => {
  const g = goal("members");
  g.count = 800;
  const a = make("group", { goal: g.id }),
    b = make("group", { goal: g.id });
  const reading = (ref: string, count: number) =>
    make("reading", { goal: g.id, day: today, ref, count });
  const rows = [g, a, b, reading(a.id, 600), reading(a.id, 320)];
  expect(progress(g, book(rows)).percent).toBeNull();
  expect(progress(g, book([...rows, reading(b.id, 80)]))).toMatchObject({
    value: 400n,
    percent: 50,
  });
  for (const [baseline, value] of [
    ["80", "60"],
    ["60", "80"],
  ] as const)
    expect(
      metricRate(
        make("metric", { baseline, value }),
        make("measure", { value: "70" }),
      ),
    ).toBe(50);
});
it("does not count promises, free platforms or noncash assistance as expenses", () => {
  const c = payment("commitment", "800");
  const rows = [c, payment("platform", "0"), make("aid")];
  expect(balance(rows).cash).toBe(0n);
  expect(obligations(rows, 2027).total).toBe(800n);
  rows.push(payment("settle", "800", { ref: c.id }));
  expect(obligations(rows, 2027).total).toBe(0n);
  expect(balance(rows).cash).toBe(-800n);
});
