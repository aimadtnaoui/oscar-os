import { report, groupAmounts } from "../shared/annual/reports";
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

it("tracks today's cash including loans, without subtracting outstanding debt or allocations", () => {
  const cashGoal = { ...goal("income"), amount: "10000000" };
  const car = goal("purchase");
  const old = payment("legacy", "12500", { day: "2026-12-01" });
  const income = payment("earned", "400000");
  const loan = payment("loan", "200000");
  const purchase = payment("buy", "100000", { goal: car.id });
  const repayment = payment("pay", "50000", { ref: loan.id });
  const records = [old, income, loan, purchase, repayment];
  const b = balance(records);
  expect(b.ledger.map((m) => m.cash)).toEqual([
    0n,
    400000n,
    600000n,
    500000n,
    450000n,
  ]);
  expect(b).toMatchObject({
    debt: 162500n,
    earned: 400000n,
    spent: 100000n,
    repaid: 50000n,
  });
  expect(progress(cashGoal, book(records))).toMatchObject({
    value: 450000n,
    percent: 4.5,
  });
  const reached = [
    payment("earned", "10000000"),
    payment("reserve", "8000000", { goal: car.id }),
  ];
  expect(progress(cashGoal, book(reached))).toMatchObject({
    done: true,
    percent: 100,
  });
  expect(
    progress(cashGoal, book([...reached, { ...purchase, amount: "8000000" }])),
  ).toMatchObject({
    done: false,
    value: 2000000n,
    percent: 20,
    remaining: 8000000n,
  });
});

it("recalculates balances in Moroccan wall time, keeping older untimed rows stable", () => {
  const first = payment("earned", "500");
  const second = payment("cost", "100");
  const earlier = payment("gift", "200", { time: "09:05" });
  const later = payment("salary", "800", { time: "17:30" });
  const rows = [first, second, later, earlier];
  expect(balance(rows).ledger.map((m) => m.cash)).toEqual([
    500n,
    400n,
    600n,
    -200n,
  ]);
  expect(
    balance([
      first,
      second,
      later,
      { ...earlier, time: "19:00", amount: "450" },
    ]).ledger.map((m) => m.cash),
  ).toEqual([500n, 400n, -400n, 50n]);
  expect(
    progress({ ...goal("income"), amount: "200" }, book(rows)),
  ).toMatchObject({ value: -200n, remaining: 400n, percent: 0 });
});

it("keeps opening balances in trends but separates earned income, loan principal, sales and gifts", () => {
  const loan = payment("loan", "300", { day: "2027-04-01" });
  const b = balance([
    loan,
    payment("earned", "1001", { name: "Test" }),
    payment("earned", "50", { name: "test" }),
    payment("gift", "49"),
    payment("sale", "500"),
    payment("cost", "101"),
    payment("advance", "99"),
    payment("pay", "200", { ref: loan.id }),
    payment("commitment", "6000"),
  ]);
  const month = report(b.ledger, "2027-05", 2000n, today);
  expect(month.points.map((p) => p.cash)).toEqual([300n, 300n, 1500n]);
  expect(month.points.at(-1)).toMatchObject({ debt: 100n, percent: 75 });
  expect(month).toMatchObject({
    incoming: 1600n,
    outgoing: 400n,
    repaid: 200n,
    loans: 0n,
    sales: 500n,
  });
  expect(groupAmounts(month.earned)).toEqual([{ name: "Test", value: 1051n }]);
  const annual = report(b.ledger, "2027", 2000n, today);
  expect(annual).toMatchObject({ incoming: 1900n, loans: 300n });
  expect(annual.points).toHaveLength(5);
  expect(annual.points.at(-1)?.cash).toBe(b.cash);
});

it("preserves the closing team count when a later year begins", () => {
  const team = { ...goal("team"), count: 1 };
  const staff = payment("staff", "10000", {
    goal: team.id,
    day: "2027-12-15",
    end: "2027-12-31",
    due: 31,
  });
  const state = book([team, staff]);
  expect(progress(team, state).value).toBe(0n);
  expect(progress(team, { ...state, today: "2027-12-31" }).done).toBe(true);
  expect(progress(team, { ...state, today: "2028-04-01" })).toMatchObject({
    done: true,
    value: 1n,
  });
});
