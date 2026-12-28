import { expect, it } from "vitest";
import {
  anchor,
  disciplineRequest,
  editable,
  firstDay,
  localDay,
  overlapsYear,
  untilTomorrow,
  periods,
  rate,
  shift,
  status,
  weekday,
  type Habit,
} from "../shared/discipline";

const habit = (start = firstDay, mask = 127, done: string[] = []): Habit => ({
  id: 1,
  start,
  last: null,
  versions: [{ from: start, name: "الصلاة", mask }],
  done,
});

it("uses Moroccan civil dates across midnight, Ramadan, year boundaries and leap day", () => {
  expect(localDay(new Date("2024-12-31T23:05Z"))).toBe("2025-01-01");
  expect(untilTomorrow(new Date("2024-03-09T23:00Z"))).toBe(25 * 3600000);
  expect(untilTomorrow(new Date("2024-04-14T00:00Z"))).toBe(23 * 3600000);
  expect(untilTomorrow(new Date("2024-12-31T22:59:59.999Z"))).toBe(1);
  expect(localDay(new Date("2027-02-15T23:05Z"))).toBe("2027-02-15");
  expect(shift("2028-02-28", 1)).toBe("2028-02-29");
  expect(weekday("2027-01-04")).toBe(0);
  expect(anchor(2028, firstDay)).toBe("2028-01-01");
  expect(anchor(2027, "2028-01-05")).toBe("2027-12-31");
});

it("weights occurrences equally, includes pending today, and never counts tomorrow or rest days", () => {
  const now = "2027-01-04";
  const a = habit("2027-01-03", 127, ["2027-01-03"]);
  const b = habit(now, 1, [now]);
  expect(periods([a, b], now, now)).toEqual({
    day: rate(1, 2),
    week: rate(1, 2),
    month: { done: 2, total: 3, percent: 66.7 },
    year: rate(2, 3),
  });
  expect(periods([a, b], firstDay, now).day.percent).toBeNull();
  expect(periods([b], now, "2027-01-10").week.total).toBe(1);
  expect(status(a, now, now)).toBe("pending");
  expect(status(a, now, shift(now, 1))).toBe("missed");
  expect(status(b, shift(now, 1), shift(now, 2))).toBe("off");
  expect(editable(status(a, shift(now, 1), now))).toBe(false);
});

it("counts Monday through Sunday across years independently of month and year", () => {
  const jan = "2028-01-01";
  const h = habit("2027-12-26", 127, ["2027-12-26", "2027-12-31", jan]);
  const now = "2028-01-03";
  expect(periods([h], jan, now)).toEqual({
    day: rate(1, 1),
    week: rate(2, 7),
    month: rate(1, 3),
    year: rate(1, 3),
  });
  expect(periods([h], "2027-12-31", now).week).toEqual(rate(2, 7));
  expect(periods([habit()], "2028-12-31", "2029-01-01").year.total).toBe(366);
});

it("preserves earlier masks and the final inclusive day after deletion and correction", () => {
  const h = habit("2027-01-03", 127, ["2027-01-03"]);
  h.versions.push({ name: "الصلاة", from: "2027-01-05", mask: 4 });
  h.last = "2027-01-06";
  const now = "2027-01-20";
  expect(periods([h], now, now).year).toEqual(rate(1, 3));
  expect(status(h, "2027-01-13", now)).toBe("outside");
  h.done.push("2027-01-06");
  expect(periods([h], now, now).year).toEqual(rate(2, 3));
  expect(periods([h], now, now).week.percent).toBeNull();
});

it("rejects invalid names, masks, local dates and extra fields", () => {
  const valid = { year: 2027, today: firstDay, revision: 1 };
  for (const name of ["  ", "\n", "a\u202eb", "أ".repeat(121)])
    expect(
      disciplineRequest.safeParse({
        ...valid,
        change: { kind: "create", name, mask: 1 },
      }).success,
    ).toBe(false);
  for (const mask of [0, 128, 1.5])
    expect(
      disciplineRequest.safeParse({
        ...valid,
        change: { kind: "edit", name: "رياضة", mask, id: 1 },
      }).success,
    ).toBe(false);
  expect(disciplineRequest.safeParse({ year: 2027, admin: true }).success).toBe(
    false,
  );
  expect(
    disciplineRequest.safeParse({
      ...valid,
      today: "2027-02-29",
      change: { kind: "remove", id: 1 },
    }).success,
  ).toBe(false);
});

it("never rounds a missed occurrence to full completion or offers a habit outside its year", () => {
  expect(rate(2189, 2190).percent).toBe(99.9);
  expect(rate(2190, 2190).percent).toBe(100);
  expect(overlapsYear(habit("2028-01-01"), 2027)).toBe(false);
  expect(overlapsYear({ ...habit(), last: "2027-12-31" }, 2028)).toBe(false);
  expect(overlapsYear({ ...habit(), last: "2028-01-01" }, 2028)).toBe(true);
});
