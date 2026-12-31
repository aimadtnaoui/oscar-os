import { it, expect } from "vitest";
import type { Book, Entry, Goal } from "../shared/annual/model";
import { balance } from "../shared/annual/money";
import { progress } from "../shared/annual/progress";
import { annualSeries } from "../shared/annual/trajectory";
import { annualPace } from "../shared/monthly";
import { results } from "../server/src/monthly/results";

const g: Goal = {
  kind: "goal",
  mode: "income",
  name: "نقد",
  area: "finance",
  id: "g",
  amount: "50000",
};
function book(entries: Entry[], today = "2028-03-02"): Book {
  return { entries, year: 2028, today, revision: 1, initialized: true };
}
function read(goal: Goal, b: Book) {
  return annualSeries(goal, b, balance(b.entries).ledger);
}
it("plots exact annual cash closes and keeps opening stock out of monthly flows after corrections", () => {
  const b = book([
    { id: "a", kind: "opening", day: "2028-01-01", amount: "9007199254740993" },
    { id: "b", kind: "earned", day: "2028-01-20", amount: "111" },
    { id: "c", kind: "cost", day: "2028-01-20", amount: "11" },
    { id: "d", kind: "cost", day: "2028-01-21", amount: "50" },
  ]);
  const points = () => read(g, b)!.points;
  const net = () =>
    results(
      "2028-01",
      b.today,
      {
        goals: [
          {
            id: "x",
            title: "الصافي",
            source: "net",
            target: "100",
            unit: "درهم",
            logs: [],
            annual: null,
          },
        ],
        review: null,
      },
      b.entries,
      [],
    ).series.x!.value;
  expect(points()).toEqual([
    { day: "2028-01-01", value: "9007199254740993" },
    { day: "2028-01-20", value: "9007199254741093" },
    { day: "2028-01-21", value: "9007199254741043" },
  ]);
  expect(net()).toBe("50");
  b.entries[3]!.amount = "120";
  expect(points().at(-1)!.value).toBe("9007199254740973");
  expect(net()).toBe("-20");
  b.entries.splice(1, 1);
  expect(points().at(-1)!.value).toBe(String(progress(g, b).value));
  expect(net()).toBe("-131");
  b.entries.push({ id: "u", kind: "loan", amount: "3000" });
  expect(read(g, b)?.points).toEqual([]);
});
it("aligns observation dates with the exact deadline, leap-month fallback and current day", () => {
  const target: Goal = { ...g, mode: "purchase", month: "2028-02" };
  const b = book([
    { id: "a", kind: "reserve", goal: g.id, amount: "500", day: "2028-02-14" },
    { id: "b", kind: "release", goal: g.id, amount: "300", day: "2028-02-29" },
    { id: "c", kind: "buy", goal: g.id, amount: "450", day: "2028-03-01" },
  ]);
  expect(read(target, b)).toEqual({
    start: "2028-01-01",
    end: "2028-02-29",
    points: [
      { day: "2028-02-14", value: "500" },
      { day: "2028-02-29", value: "200" },
    ],
  });
  expect(read({ ...target, deadline: "2028-02-14" }, b)!.points).toHaveLength(
    1,
  );
  const full = { ...target, deadline: "2028-03-31" };
  expect(read(full, b)!.points.at(-1)!.value).toBe("450");
  b.today = "2028-02-28";
  expect(read(full, b)!.points).toHaveLength(1);
  expect(annualPace(full, b)).toBeCloseTo(5900 / 91);
  b.today = "2028-02-29";
  expect(annualPace(full, b)).toBeCloseTo(6000 / 91);
  b.today = "2027-12-31";
  expect(read(full, b)?.points).toEqual([]);
});
it("retains progress without treating a task due date as a completion, and waits for complete group observations", () => {
  const steps: Goal = { ...g, mode: "steps" };
  const b = book([
    { id: "t", kind: "task", goal: g.id, day: "2028-02-14", done: true },
  ]);
  expect(progress(steps, b).percent).toBe(100);
  expect(read(steps, b)).toBeUndefined();
  const members: Goal = { ...g, mode: "members", count: 100 };
  const groups = book([
    { id: "a", kind: "group", goal: g.id },
    { id: "b", kind: "group", goal: g.id },
    {
      id: "1",
      kind: "reading",
      ref: "a",
      goal: g.id,
      count: 20,
      day: "2028-01-05",
    },
  ]);
  expect(read(members, groups)?.points).toEqual([]);
  groups.entries.push(
    {
      id: "2",
      kind: "reading",
      ref: "b",
      goal: g.id,
      count: 19,
      day: "2028-02-20",
    },
    {
      id: "3",
      kind: "reading",
      ref: "a",
      goal: g.id,
      count: 12,
      day: "2028-02-23",
    },
  );
  expect(read(members, groups)!.points).toEqual([
    { day: "2028-02-20", value: "39" },
    { day: "2028-02-23", value: "31" },
  ]);
});

it("keeps a required annual path without generating a zero observation", () => {
  const target = { ...g, deadline: "2028-02-29" };
  const b = book([], "2028-01-30");
  expect(read(target, b)).toEqual({
    start: "2028-01-01",
    end: target.deadline,
    points: [],
  });
  expect(annualPace(target, b)).toBe(50);
  expect(read({ ...target, mode: "event" }, b)).toBeUndefined();
});
