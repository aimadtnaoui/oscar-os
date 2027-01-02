import { it, expect } from "vitest";
import {
  coverage,
  memberships,
  nextSession,
  overview,
  pinnedGoals,
  reminders,
} from "../shared/annual/dashboard";
import { progress } from "../shared/annual/progress";
import { type Book, type Entry, type Goal } from "../shared/annual/model";
import { alertTiming, mad } from "../client/src/annual/common";
const today = "2027-04-23";
function book(...entries: Entry[]): Book {
  return { entries, year: 2027, today, revision: 0, initialized: true };
}
function goal(mode: Goal["mode"]): Goal {
  return { kind: "goal", id: mode, area: "life", mode, name: mode };
}
const car = { ...goal("purchase"), name: "BMW E60", amount: "8000000" };
const target = { ...goal("income"), amount: "10000000" };
const record = (kind: Entry["kind"], amount: string): Entry => ({
  kind,
  id: kind,
  amount,
  day: today,
});
it("formats precise MAD amounts without fractional noise", () => {
  expect(
    [
      "2500000",
      "10000000",
      "775000",
      "25000",
      "25050",
      "9007199254740993",
      "-1",
    ].map(mad),
  ).toEqual([
    "25.000 درهم",
    "100.000 درهم",
    "7.750 درهم",
    "250 درهم",
    "250 درهم",
    "90.071.992.547.409 درهم",
    "0 درهم",
  ]);
});
it("matches actual cash and the income goal while retaining separate monthly flows", () => {
  const data = book(
    target,
    car,
    { ...record("legacy", "90000"), day: "2026-12-10" },
    record("earned", "2300000"),
    record("loan", "300000"),
    record("cost", "50000"),
    { ...record("pay", "50000"), ref: "loan" },
  );
  const { totals, earned, spent, percent } = overview(data);
  expect([earned, spent, totals.debt, totals.cash, percent]).toEqual([
    2300000n,
    50000n,
    340000n,
    2500000n,
    25,
  ]);
  expect(progress(target, data).value).toBe(totals.cash);
  expect(coverage(totals.cash, 8000000n)).toEqual({
    percent: 31.25,
    remaining: 5500000n,
  });
  expect(coverage(-1n, 8000000n)).toEqual({ percent: 0, remaining: 8000001n });
  data.entries.push(record("gift", "6000000"));
  expect(coverage(overview(data).totals.cash, 8000000n).percent).toBe(100);
  expect(progress(car, data).done).toBe(false);
  data.entries.push({ ...record("buy", "8000000"), goal: car.id });
  expect(progress(car, data).done).toBe(true);
  expect(overview(data).totals.cash).toBe(500000n);
});
it("distinguishes initial pins from an explicitly empty or reordered list", () => {
  const b = book(target, car);
  expect(pinnedGoals(b)).toEqual([car]);
  expect(pinnedGoals({ ...b, pins: [] })).toEqual([]);
  expect(pinnedGoals({ ...b, pins: [target.id, car.id] })).toEqual([
    target,
    car,
  ]);
  expect(reminders(book(goal("team"), goal("care")))).toEqual([]);
});
it("uses three calendar months and the last actual session, including corrections", () => {
  expect(nextSession("2027-01-31")).toBe("2027-04-30");
  expect(nextSession("2027-11-30")).toBe("2028-02-29");
  expect(nextSession("2028-11-30")).toBe("2029-02-28");
  const care = goal("care");
  const session = {
    ...record("treatment", "500"),
    day: "2027-01-31",
    goal: care.id,
    next: "2027-05-10",
  };
  const b = book(care, session, record("earned", "1000"));
  expect(reminders({ ...b, today: "2027-04-22" })).toHaveLength(0);
  expect(reminders(b)).toMatchObject([{ date: "2027-04-30", overdue: false }]);
  session.day = "2027-01-22";
  expect(reminders(b)).toMatchObject([{ date: "2027-04-22", overdue: true }]);
  expect(overview(b).totals.cash).toBe(500n);
});
it("does not treat unknown previous membership as zero or invent an aggregate", () => {
  const g = goal("members");
  const row = (
    kind: "group" | "reading",
    id: string,
    extra: Partial<Entry> = {},
  ): Entry => ({ kind, id, goal: g.id, ...extra });
  const rows = [
    row("group", "a"),
    row("group", "b"),
    row("reading", "old", { ref: "a", day: "2027-03-31", count: 800 }),
    row("reading", "now", { ref: "a", day: today, count: 790 }),
  ];
  const summary = () => memberships(rows, g, "2027-04");
  expect(summary()).toMatchObject({ total: null, growth: null, points: [] });
  rows.push(row("reading", "first", { ref: "b", day: today, count: 200 }));
  expect(summary()).toMatchObject({
    total: 990n,
    growth: null,
    list: [{ growth: -10n }, { growth: null }],
    points: [{ day: today, value: 990n }],
  });
  rows.push(
    row("reading", "second", { ref: "b", day: "2027-04-25", count: 220 }),
  );
  expect(summary()).toMatchObject({
    total: 1010n,
    growth: 20n,
    from: today,
    list: [{ growth: -10n }, { growth: 20n, from: today }],
  });
});
it("alerts only on unpaid salaries, dated tasks and real obligations in the selected year", () => {
  const staff = {
    ...record("staff", "300000"),
    name: "test",
    day: "2027-04-01",
    due: 25,
  };
  const b = book(
    staff,
    goal("steps"),
    {
      id: "task",
      kind: "task",
      name: "task",
      goal: "steps",
      day: "2027-04-28",
    },
    { ...record("commitment", "8000"), name: "test" },
  );
  expect(reminders(b).map((a) => a.kind)).toEqual([
    "commitment",
    "salary",
    "appointment",
  ]);
  b.entries.push(
    { ...record("salary", "300000"), ref: staff.id, month: "2027-04" },
    { ...record("settle", "8000"), ref: "commitment" },
  );
  expect(reminders(b).map((a) => a.kind)).toEqual(["negative", "appointment"]);
  expect(reminders({ ...b, today: "2028-01-01" })).toEqual([]);
});

it("describes upcoming and overdue alerts without inventing a day for month-only dates", () => {
  const timing = (date: string) => alertTiming(date, "2028-03-01");
  expect(timing("2028-02-28")).toBe("متأخر منذ يومين");
  expect(timing("2028-02-29")).toBe("متأخر منذ يوم");
  expect(timing("2028-03-01")).toBe("الموعد اليوم");
  expect(timing("2028-03-03")).toBe("الموعد القادم بعد يومين");
  expect(timing("2028-03-06")).toBe("الموعد القادم بعد 5 أيام");
  expect(timing("2028-03")).toBe("هذا الشهر");
  expect(alertTiming("2028-04", "2028-03-31")).toBe("الشهر المقبل");
});

it("compares the closing readings on both the first and last recorded days", () => {
  const members = goal("members");
  const rows: Entry[] = [
    { id: "group", kind: "group", goal: members.id },
    ...[10, 15, 19].map((count, i): Entry => ({
      id: String(i),
      kind: "reading",
      ref: "group",
      goal: members.id,
      count,
      day: i === 2 ? "2027-04-20" : "2027-04-12",
    })),
  ];
  expect(memberships(rows, members, "2027-04")).toMatchObject({
    growth: 4n,
    total: 19n,
    list: [{ growth: 4n }],
  });
});

it("uses explicit goal and outstanding debt dates with a month-only fallback", () => {
  const debt = {
    ...record("legacy", "10001"),
    name: "دين",
    day: "2026-10-12",
    deadline: "2027-04-22",
  };
  const b = book(
    debt,
    { ...target, deadline: "2027-04-27" },
    { ...car, month: "2027-04", deadline: "2027-08-01" },
    { ...goal("event"), month: "2027-04" },
    { ...record("pay", "10000"), ref: debt.id },
    record("earned", "10000"),
  );
  expect(reminders(b)).toMatchObject([
    { kind: "appointment", date: "2027-04", overdue: false },
    { kind: "debt", date: "2027-04-22", overdue: true, value: 1n },
    { kind: "goal", date: "2027-04-27", overdue: false },
  ]);
  b.entries.push({ ...record("pay", "1"), id: "last", ref: debt.id });
  expect(reminders(b).some((e) => e.kind === "debt")).toBe(false);
});
