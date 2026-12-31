import { describe, it, expect } from "vitest";
import { results } from "../server/src/monthly/results";
import {
  adjacent,
  monthEnd,
  pace,
  annualPace,
  type Plan,
} from "../shared/monthly";
import { localDay } from "../shared/discipline";
import type { Entry, Goal } from "../shared/annual/model";
import { defaults, preferences } from "../shared/notifications";
import { moroccanTime } from "./notification-time";

describe("Smart pace", () => {
  it("uses Moroccan civil days at midnight, leap day, month and year ends", () => {
    expect(localDay(moroccanTime("2028-03-01T00:01"))).toBe("2028-03-01");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
    expect(monthEnd("2027-02")).toBe("2027-02-28");
    expect(adjacent("2028-01", false)).toBe("2027-12");
    expect(adjacent("2027-12", true)).toBe("2028-01");
    const start = "2028-02-01",
      end = "2028-02-29";
    expect(pace(start, end, "2028-01-31")).toBe(0);
    expect(pace(start, end, start)).toBeCloseTo(100 / 29);
    expect(pace(start, end, "2028-02-28")).toBeCloseTo(2800 / 29);
    expect(pace(start, end, end)).toBe(100);
    expect(pace(start, end, "2028-03-01")).toBe(100);
    const book = { year: 2028, today: end };
    expect(annualPace({} as Goal, book)).toBeCloseTo(6000 / 366);
    expect(annualPace({ month: "2028-02" } as Goal, book)).toBe(100);
    expect(annualPace({ deadline: "2028-04-09" } as Goal, book)).toBe(60);
  });
  it("excludes opening stock, allocations, past and future movements and uses net signed flows", () => {
    const goals: Plan["goals"] = (
      ["earned", "net", "pay", "aid", "habits"] as const
    ).map((source) => ({
      source,
      id: source,
      title: source,
      target: "1000",
      unit: "",
      annual: null,
      logs: [],
    }));
    const entries = [
      { kind: "opening", amount: "9999999", day: "2027-01-01" },
      { kind: "earned", amount: "300", day: "2027-01-31" },
      { kind: "legacy", id: "debt", amount: "500" },
      { kind: "loan", id: "undated", amount: "2000" },
      { kind: "earned", amount: "1201", day: "2027-02-02" },
      { kind: "reserve", goal: "item", amount: "200", day: "2027-02-02" },
      { kind: "aid", amount: "800", day: "2027-02-02" },
      { kind: "pay", amount: "500", ref: "debt", day: "2027-02-02" },
      { kind: "cost", amount: "900", day: "2027-02-03" },
    ] as Entry[];
    const run = () =>
      results("2027-02", "2027-02-02", { goals, review: null }, entries, []);
    expect(run()).toMatchObject({
      earned: "1201",
      expenses: "800",
      completed: 1,
      discipline: null,
      series: {
        net: { values: ["0", "-99"], percent: 0 },
        pay: { value: "500" },
        aid: { value: "800" },
        earned: { value: "1201", percent: 120.1 },
      },
    });
    entries[4]!.amount = "2000";
    expect(run().series.net!.value).toBe("700");
    expect(
      results("2027-03", "2027-02-28", { goals, review: null }, entries, [])
        .series.net!.values,
    ).toEqual([]);
  });
  it("uses only scheduled checks through today for the monthly goal and review", () => {
    const plan: Plan = {
      review: null,
      goals: [
        {
          id: "habit",
          title: "",
          source: "habits",
          unit: "مرة",
          annual: null,
          logs: [],
          target: "200",
        },
      ],
    };
    const habit = {
      id: 1,
      start: "2027-04-01",
      last: null,
      versions: [{ from: "2027-04-01", name: "تمرين", mask: 127 }],
      done: ["2027-04-02", "2027-04-03"],
    };
    const read = () => results("2027-04", "2027-04-02", plan, [], [habit]);
    expect(read()).toMatchObject({
      discipline: 50,
      series: { habit: { percent: 50, values: ["0", "100"] } },
    });
    habit.done.push("2027-04-01");
    expect(read()).toMatchObject({ discipline: 100, completed: 1 });
  });
  it("upgrades saved notification rules without changing previous preferences", () => {
    const old = {
      ...defaults,
      enabled: false,
      review: undefined,
      planning: undefined,
    };
    expect(preferences.parse(old)).toMatchObject({
      enabled: false,
      review: { time: "21:00" },
      planning: { time: "10:00" },
    });
  });
});
