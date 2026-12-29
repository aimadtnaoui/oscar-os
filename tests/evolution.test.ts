import { expect, it } from "vitest";
import { type Entry, type Book } from "../shared/annual/model";
import { localDay, periods, type Habit } from "../shared/discipline";
import {
  arrange,
  evolutionInput,
  metricIds,
  visible,
} from "../shared/evolution";
import { nextYear } from "../server/src/annual/transition";
import { calculate } from "../server/src/evolution/engine";
import { range } from "../server/src/evolution/periods";

const today = "2027-04-15";
function book(entries: Entry[], year = 2027): Book {
  return { year, today, entries, revision: 0, initialized: true };
}
function source(entries: Entry[] = [], habits: Habit[] = []) {
  return {
    books: [book(entries)],
    window: range("year", 2027, today, [2027]),
    retired: new Set<string>(),
    habits,
  };
}
it("uses Moroccan dates, civil weeks, leap months and no future periods", () => {
  const midnight = localDay(new Date("2027-02-15T23:30:00Z"));
  expect(range("month", 2027, midnight, [2027]).end).toBe("2027-02-15");
  expect(range("week", 2027, today, [2027])).toMatchObject({
    start: "2027-04-12",
    end: today,
    previous: { start: "2027-04-05", end: "2027-04-08" },
  });
  expect(range("quarter", 2027, today, [2027]).buckets).toHaveLength(3);
  expect(
    range("month", 2028, "2028-03-31", [2027, 2028], "2028-02-23").buckets,
  ).toHaveLength(29);
  expect(range("year", 2028, today, [2027, 2028]).buckets).toEqual([]);
  expect(range("all", 2027, today, [2027, 2028]).buckets).toEqual([
    { start: "2027-01-01", end: today },
  ]);
});
it("uses closing cash and debt, exact centimes, earned flows and annual targets", () => {
  const { lines } = calculate(
    "finance",
    source([
      { id: "g", kind: "goal", mode: "income", amount: "1000000", name: "هدف" },
      {
        id: "m",
        kind: "earned",
        day: "2027-01-02",
        amount: "400000",
        name: "دخل",
      },
      { id: "l", kind: "loan", day: "2027-02-01", amount: "200000" },
      { id: "b", kind: "buy", goal: "x", day: "2027-03-01", amount: "100000" },
      { id: "p", kind: "pay", ref: "l", day: "2027-04-01", amount: "50000" },
      { id: "s", kind: "earned", name: "آخر", day: today, amount: "1" },
    ]),
  );
  expect(lines.cash?.[0]?.points.map((p) => p.value)).toEqual([
    "400000",
    "600000",
    "500000",
    "450001",
  ]);
  expect(lines.flows?.map((s) => s.value)).toEqual(["400001", "100000"]);
  expect(lines.sources?.[1]?.points[0]?.value).toBeNull();
  expect(lines.debt?.[0]?.value).toBe("150000");
  expect(lines.target?.[0]?.value).toBe("45");
});
it("reflects historical corrections across a year boundary without duplicate income", () => {
  function results(amount: string) {
    const prev: Entry[] = [
      { id: "i", kind: "earned", day: "2027-01-01", name: "دخل", amount },
      { id: "d", kind: "loan", amount: "200", day: today },
    ];
    const entries = nextYear(prev, 2028, [
      { id: "p", kind: "pay", day: "2028-01-02", ref: "d", amount: "99" },
    ]);
    const window = range("all", 2028, "2028-01-04", [2027, 2028]);
    return calculate("years", {
      ...source(),
      books: [book(prev), book(entries, 2028)],
      window,
    }).lines;
  }
  expect(results("9007199254740993").closing?.[0]?.value).toBe(
    "9007199254741094",
  );
  const r = results("102");
  expect(r.closing?.[0]).toMatchObject({ previous: "302", value: "203" });
  expect(r.yearlyFlows?.[0]).toMatchObject({ previous: "102", value: "0" });
  expect(r.achieved?.[0]?.value).toBeNull();
});
it("matches the original discipline denominator including version changes, retirement, pending today and off days", () => {
  const habits: Habit[] = [
    {
      id: 1,
      start: "2027-04-12",
      last: "2027-04-14",
      versions: [
        { from: "2027-04-12", name: "أ", mask: 1 },
        { from: "2027-04-14", name: "ب", mask: 127 },
      ],
      done: ["2027-04-12"],
    },
    {
      id: 2,
      start: today,
      last: null,
      versions: [{ name: "الرياضة", mask: 127, from: today }],
      done: [],
    },
  ];
  const s = {
    ...source([], habits),
    window: range("week", 2027, today, [2027]),
  };
  const { days, lines } = calculate("discipline", s);
  expect(days?.map((d) => d.percent)).toEqual([100, null, 0, 0]);
  expect(lines.checks?.map((l) => l.value)).toEqual(["1", "2"]);
  expect(lines.adherence?.[0]?.value).toBe(
    String(periods(habits, today, today).week.percent),
  );
  expect(lines.habits?.map((l) => l.value)).toEqual(["50", "0"]);
  expect(calculate("body", s).lines.sport?.[0]?.value).toBe("0");
});
it("does not infer purchase dates from savings, cash or task deadlines", () => {
  const entries: Entry[] = [
    { id: "a", kind: "goal", mode: "income", name: "نقد", amount: "500" },
    { id: "b", kind: "goal", mode: "purchase", name: "شراء", amount: "100" },
    { id: "c", kind: "goal", mode: "steps", name: "مهام" },
    { id: "i", kind: "gift", day: today, amount: "900" },
    { id: "s", kind: "reserve", goal: "b", day: today, amount: "100" },
    { id: "t", kind: "task", goal: "c", done: true, day: today },
  ];
  const before = calculate("goals", source(entries));
  expect(before.events).toEqual([]);
  expect(before.goals?.map((g) => g.status)).toEqual([
    "مكتمل",
    "قيد الإنجاز",
    "مكتمل",
  ]);
  const after = calculate(
    "goals",
    source([
      ...entries,
      { id: "p", kind: "buy", goal: "b", day: today, amount: "100" },
    ]),
  );
  expect(after.events).toEqual([{ day: today, label: "شراء" }]);
  expect(after.lines.completed?.[0]?.value).toBe("1");
  expect(after.lines.overall).toBeUndefined();
});
it("uses only absolute observations, keeps negative growth and reads the configured membership target", () => {
  const rows: Entry[] = [
    { id: "g", kind: "goal", mode: "members", count: 80, name: "أعضاء" },
    { id: "a", kind: "group", goal: "g", name: "أ" },
    { id: "b", kind: "group", goal: "g", name: "ب" },
    {
      id: "x",
      kind: "reading",
      goal: "g",
      ref: "a",
      day: "2027-01-03",
      count: 25,
    },
    {
      id: "y",
      kind: "reading",
      goal: "g",
      ref: "b",
      day: "2027-01-08",
      count: 20,
    },
    { id: "z", kind: "reading", goal: "g", ref: "a", day: today, count: 16 },
  ];
  const r = calculate("groups", source(rows));
  expect(r.lines.total?.[0]?.points).toEqual([
    { day: "2027-01-08", value: "45" },
    { day: today, value: "36" },
  ]);
  expect(r.lines.growth?.[0]?.value).toBe("-9");
  expect(r.lines.audience?.[0]?.value).toBe("45");
  expect(r.ranking?.[0]?.name).toBe("ب");
});
it("keeps original measurement names, photo references and appointments separate", () => {
  const s = source([
    { id: "g", kind: "goal", mode: "body", name: "الجسم" },
    { id: "m", kind: "metric", goal: "g", name: "قياس أ" },
    {
      id: "v",
      kind: "measure",
      goal: "g",
      day: today,
      ref: "m",
      value: "8123",
    },
    {
      id: "f",
      kind: "photo",
      goal: "g",
      day: today,
      photo: "image",
      category: "جانب",
    },
    { id: "c", kind: "goal", mode: "care", name: "عناية" },
    {
      id: "t",
      kind: "treatment",
      goal: "c",
      day: today,
      name: "جلسة",
      next: "2027-08-01",
    },
  ]);
  const r = calculate("body", s);
  expect(r.lines.measurements?.[0]).toMatchObject({
    name: "قياس أ",
    value: "8123",
    previous: null,
  });
  expect(r.events?.map((e) => !!e.planned)).toEqual([false, true]);
  expect(
    calculate("body", { ...s, window: range("all", 2027, today, [2027]) })
      .photos,
  ).toEqual([{ day: today, id: "image", label: "جانب" }]);
});
it("appends newly registered metrics without resetting order or accepting unknown axes", () => {
  const old = arrange();
  old.metrics = ["debt", "cash"];
  old.hidden = ["cash"];
  const current = arrange(old);
  expect(current.metrics).toHaveLength(metricIds.length);
  expect(visible(current, "finance")).toEqual([
    "debt",
    "flows",
    "target",
    "sources",
  ]);
  expect(
    evolutionInput.safeParse({ year: 2027, axis: "security" }).success,
  ).toBe(false);
  expect(
    evolutionInput.safeParse({
      save: { ...current, hidden: metricIds },
      revision: 0,
    }).success,
  ).toBe(false);
});

it("derives staff levels on effective dates without marking a hiring milestone", () => {
  const r = calculate(
    "goals",
    source([
      { id: "team", kind: "goal", mode: "team", name: "توظيف", count: 1 },
      {
        id: "one",
        kind: "staff",
        goal: "team",
        day: "2027-01-02",
        end: "2027-02-28",
      },
      { id: "two", kind: "staff", goal: "team", day: "2027-05-01" },
    ]),
  );
  expect(r.goals?.[0]?.series?.points).toEqual([
    { day: "2027-01-02", value: "1" },
    { day: "2027-03-01", value: "0" },
  ]);
  expect(r.events).toEqual([]);
});

it("compares annual discipline by eligible days and excludes future dates", () => {
  const window = range("all", 2028, "2028-01-02", [2027, 2028]);
  const s = source(
    [],
    [
      {
        id: 1,
        start: "2027-12-31",
        last: null,
        versions: [{ name: "أ", from: "2027-12-31", mask: 127 }],
        done: ["2027-12-31", "2028-01-01"],
      },
    ],
  );
  const r = calculate("years", {
    ...s,
    books: [book([]), book([], 2028)],
    window,
  });
  expect(r.lines.yearlyRate?.[0]).toMatchObject({
    previous: "100",
    value: "50",
  });
  expect(r.days).toBeUndefined();
});
