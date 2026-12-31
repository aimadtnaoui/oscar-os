import { expect, it } from "vitest";
import { balance } from "../shared/annual/money";
import { type Entry, type Goal } from "../shared/annual/model";
import { progress } from "../shared/annual/progress";
import { results } from "../server/src/monthly/results";
import { targetsFor, distribute } from "../server/src/monthly/targets";
import { standardGoals, type Plan } from "../shared/monthly";
import { mad } from "../shared/dirham";
import { personalRecords } from "../server/src/monthly/records";
import { nextYear } from "../server/src/annual/transition";

const empty: Plan = { goals: [], review: null };
const income: Goal = {
  id: "cash",
  kind: "goal",
  mode: "income",
  name: "cash",
  area: "finance",
  amount: "10000000",
};
const members: Goal = {
  id: "members",
  kind: "goal",
  mode: "members",
  name: "members",
  area: "business",
  count: 100000,
};
const cash = (day: string, n: number): Entry => ({
  kind: n < 0 ? "cost" : "earned",
  day,
  id: day,
  amount: String(Math.abs(n) * 100),
});
const group: Entry = { kind: "group", id: "a", goal: "members" };
const reading = (day: string, count: number, ref = "a"): Entry => ({
  kind: "reading",
  id: day + ref,
  ref,
  day,
  goal: "members",
  count,
});
const frame = (month: string, rows: Entry[], today = "2027-12-31") => {
  const smart = targetsFor(month, today, rows);
  const scores = results(
    month,
    today,
    { ...empty, goals: smart.core },
    rows,
    [],
  );
  return { ...smart, ...scores };
};
it("preserves original weights and every centime through the final instalment", () => {
  for (const source of ["pay", "net", "growth"] as const)
    for (let i = 0; i < 12; i++) {
      const split = distribute(713557n, source, i);
      expect(split.reduce((a, b) => a + b, 0n)).toBe(713557n);
      expect(split.slice(0, -1).every((n) => n % 100n === 0n)).toBe(true);
    }
  expect(distribute(700000n, "pay", 0).map((n) => Number(n / 100n))).toEqual([
    300, 400, 400, 500, 500, 600, 600, 700, 700, 700, 800, 800,
  ]);
  expect(
    distribute(9200000n, "growth", 0).map((n) => Number(n / 100n)),
  ).toEqual([
    3000, 4000, 5000, 6000, 7000, 8000, 8000, 9000, 9000, 10000, 11000, 12000,
  ]);
  expect(mad(1000n)).toBe("10 دراهم");
  expect(mad(345232n)).toBe("3.452 درهم");
  expect(mad(-100075n)).toBe("-1.000 درهم");
});
it.each([
  [3000, 4000],
  [2000, 4041],
  [6000, 3876],
])("reweights February once after January %i", (n, target) => {
  const rows = [cash("2027-01-01", n)];
  expect(frame("2027-01", rows).targets.net.adjusted).toBe("300000");
  expect(frame("2027-02", rows).targets.net.adjusted).toBe(
    String(target! * 100),
  );
  if (n === 6000)
    expect(frame("2027-01", rows).series["core-net"]!.percent).toBe(200);
});
it("keeps periods isolated after spending, successive surpluses, corrections, deletes and rollover", () => {
  const rows = [
    cash("2027-01-30", 6000),
    cash("2027-02-11", 7000),
    cash("2027-02-12", -1000),
  ];
  expect(frame("2027-01", rows).series["core-net"]!.value).toBe("600000");
  expect(frame("2027-03", rows).targets.net.adjusted).toBe(
    String(distribute(8800000n, "net", 2)[0]),
  );
  rows.pop();
  expect(frame("2027-02", rows).series["core-net"]!.value).toBe("700000");
  rows[0] = cash("2027-01-30", 3000);
  expect(frame("2027-02", rows).targets.net.adjusted).toBe("400000");
  const carry = nextYear(rows, 2028, []);
  const jan = frame("2028-01", carry, "2028-01-31");
  expect(jan.targets.net.adjusted).toBe("270000");
  expect(jan.series["core-net"]!.value).toBe("0");
});
it("retains actual crossings, including simultaneous levels, but withdraws corrected ones", () => {
  const rows = [income, cash("2027-07-01", 100000)];
  expect(frame("2027-08", rows).targets.net.adjusted).toBe("862000");
  rows.push(cash("2027-07-02", -15000));
  const book = {
    year: 2027,
    entries: rows,
    today: "2027-12-31",
    revision: 0,
    initialized: true,
  };
  expect(progress(income, book)).toMatchObject({ done: true, value: 8500000n });
  rows[1] = cash("2027-07-01", 95000);
  expect(progress(income, book).done).toBe(false);
  rows[1] = cash("2027-07-01", 155000);
  expect(frame("2027-07", rows).awards.map((a) => a.level)).toEqual([
    100000, 150000,
  ]);
  expect(personalRecords(rows, [], 2027, book.today).best).toContainEqual(
    expect.objectContaining({ value: "15500000", date: "2027-07-01" }),
  );
});
it("does not invent group readings or growth, and preserves October's record after a fall", () => {
  const rows = [
    members,
    group,
    reading("2027-01-01", 8000),
    reading("2027-01-10", 11000),
    reading("2027-10-01", 200000),
    reading("2027-10-08", 190000),
  ];
  expect(frame("2027-01", rows).series["core-growth"]).toMatchObject({
    days: [10],
    value: "300000",
  });
  expect(frame("2027-02", rows).series["core-growth"]!.unknown).toBe(true);
  expect(frame("2027-10", rows).awards).toHaveLength(3);
  expect(frame("2027-11", rows).targets.growth.adjusted).toBe("0");
  rows.push(reading("2027-11-20", 189500));
  expect(frame("2027-11", rows).series["core-growth"]!.value).toBe("-50000");
});
it("prioritizes maturities and keeps cash, loan compliance and repayment independent", () => {
  const rows: Entry[] = [
    { id: "debt", kind: "legacy", amount: "700025", deadline: "2027-01-10" },
    {
      id: "pay",
      ref: "debt",
      kind: "pay",
      day: "2027-01-08",
      amount: "700025",
    },
    { id: "loan", kind: "loan", day: "2027-01-20", amount: "10000000" },
    {
      id: "again",
      kind: "pay",
      ref: "loan",
      day: "2027-01-21",
      amount: "10000000",
    },
  ];
  const f = frame("2027-01", rows);
  expect(f.targets.pay.adjusted).toBe("700025");
  expect(f.awards.filter((a) => a.kind === "pay")).toHaveLength(2);
  expect(balance(rows).cash).toBe(-700025n);
  const plan = standardGoals("2027-01", empty);
  const clean = plan.goals.find((g) => g.source === "clean")!;
  const score = () =>
    results("2027-01", "2027-02-01", plan, rows, []).series[clean.id]!;
  expect(score().done).toBe(false);
  rows.pop();
  expect(frame("2027-02", rows).debt).toBe("10000000");
  rows.pop();
  expect(score().done).toBe(true);
  expect(
    results("2027-01", "2027-01-31", plan, rows, []).series[clean.id]!.done,
  ).toBe(false);
});
it("seeds only January once and uses real discipline and hair logs", () => {
  const plan = standardGoals("2027-01", empty);
  expect(standardGoals("2027-02", empty).goals).toHaveLength(0);
  expect(plan.goals).toHaveLength(4);
  const habit = {
    id: 1,
    start: "2027-01-01",
    last: null,
    versions: [{ from: "2027-01-01", name: "رياضة", mask: 127 }],
    done: ["2027-01-01"],
  };
  const r = results(
    "2027-01",
    "2027-01-02",
    plan,
    [{ kind: "treatment", id: "t", day: "2027-01-01" }],
    [habit],
  );
  expect(r.series[plan.goals[0]!.id]).toMatchObject({
    value: "5000",
    done: false,
  });
  expect(r.series[plan.goals[1]!.id]!.done).toBe(true);
  plan.goals.pop();
  expect(standardGoals("2027-01", plan).goals).toHaveLength(3);
});
it("separates the opening readings of multiple groups from changes", () => {
  const rows = [
    members,
    group,
    { ...group, id: "b" },
    reading("2027-01-01", 3000),
    reading("2027-01-02", 5000, "b"),
  ];
  const initial = frame("2027-01", rows);
  expect(initial.targets.growth.adjusted).toBe("300000");
  expect(initial.series["core-growth"]!.unknown).toBe(true);
  rows.push(reading("2027-01-12", 5500, "b"));
  expect(frame("2027-01", rows).series["core-growth"]).toMatchObject({
    days: [12],
    value: "50000",
  });
});
it("does not report fractional debt as settled or carried cash as new savings", () => {
  const f = frame("2027-01", [{ id: "tiny", kind: "legacy", amount: "42" }]);
  expect(f.targets.pay.adjusted).toBe("42");
  expect(f.series["core-pay"]!.done).toBe(false);
  const open: Entry = {
    id: "open",
    kind: "opening",
    day: "2027-01-01",
    amount: "1000000",
  };
  expect(
    personalRecords([open], [], 2027, "2027-02-01").best.map((v) => v.title),
  ).toEqual(["أعلى رصيد نقدي"]);
});
