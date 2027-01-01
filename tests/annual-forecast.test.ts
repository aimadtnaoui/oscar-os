import { randomUUID } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { expect, it } from "vitest";
import { forecasts, improvement } from "../server/src/annual/forecast";
import { entriesAtClose } from "../server/src/annual/store";
import type { Entry } from "../shared/annual/model";
import { localDay, shift } from "../shared/discipline";

const jan = "2027-01-31",
  feb = "2027-02-28";
const cash: Entry = {
  id: "cash",
  kind: "goal",
  mode: "income",
  amount: "10000000",
};
const car: Entry = {
  id: "bmw",
  kind: "goal",
  mode: "purchase",
  name: "شراء BMW E60",
  amount: "8000000",
};
const debt: Entry = { id: "debt", kind: "goal", mode: "debt" };
const members: Entry = {
  id: "members",
  kind: "goal",
  mode: "members",
  count: 100000,
};
const earning = (amount: string, day = jan): Entry => ({
  kind: "earned",
  id: day,
  day,
  amount,
});
const current = (rows: Entry[], day = feb) =>
  forecasts(Number(day.slice(0, 4)), day, rows, () => [])[0]!;

it("limits forecasts to the four intended goals, never the generic car, other purchases or other thresholds", () => {
  const rows: Entry[] = [
    { ...car, id: "other", name: "شراء سيارة", art: "car" },
    { ...cash, id: "money", amount: "5000" },
    { ...members, id: "group", count: 500 },
    cash,
    car,
    debt,
    members,
  ];
  expect(forecasts(2027, jan, rows, () => []).map((f) => f.id)).toEqual([
    "cash",
    "bmw",
    "debt",
    "members",
  ]);
  expect(forecasts(2028, jan, rows, () => [])).toEqual([]);
});

it("projects the BMW from cash, including dates beyond year-end, and compares durations at the same origin", () => {
  const before = [car, earning("400000")];
  expect(current(before, jan).date).toBe("2028-08-23");
  const after = [...before, earning("5600000", feb)];
  const [f] = forecasts(2027, feb, after, (close) => {
    expect(close).toBe(jan);
    return before;
  });
  expect(f?.date).toBe("2027-03-20");
  expect(f?.change).toBeCloseTo(96.31, 2);
  expect(current(after).change).toBeUndefined();
  expect(improvement("2027-03-20", "2027-03-20", feb, jan)).toBe(0);
  expect(improvement("2027-02-10", "2027-03-02", feb, jan)).toBe(-200);
});

it("treats opening cash as stock, counts withdrawals, and distinguishes funding from a purchase", () => {
  const opening: Entry = {
    id: "o",
    kind: "opening",
    day: "2027-01-01",
    amount: "2000000",
  };
  const cost: Entry = { id: "c", kind: "cost", day: feb, amount: "2000000" };
  expect(current([car, opening]).status).toBe("unavailable");
  const rows = [car, opening, earning("6000000")];
  expect(current(rows).status).toBe("funded");
  expect(current([...rows, cost]).date).toBe("2027-03-29");
  expect(
    current([
      ...rows,
      { ...cost, kind: "buy", goal: car.id, amount: "8000000" },
    ]).status,
  ).toBe("reached");
  expect(current([cash, earning("10000000")]).status).toBe("reached");
  expect(current([cash, earning("10000000"), cost]).status).toBe("projected");
  expect(current([cash, earning("2000000"), cost]).status).toBe("unavailable");
  expect(current([cash, earning("1000000"), cost]).status).toBe("unavailable");
  expect(
    current([
      cash,
      earning("2000000"),
      { id: "l", kind: "loan", amount: "2000" },
    ]).status,
  ).toBe("unavailable");
});

it("uses a civil leap day, ignores future entries, and avoids extrapolating from zero days or outside supported dates", () => {
  const first = "2028-01-01",
    leap = "2028-02-29";
  expect(
    current([cash, earning("5000000", first)], first).date,
  ).toBeUndefined();
  expect(
    current(
      [cash, earning("5000000", first), earning("5000000", "2028-03-01")],
      leap,
    ).date,
  ).toBe(shift(leap, 59));
  expect(current([cash, earning("1")]).date).toBeUndefined();
});

it("uses actual repayments and remaining debt, reopening after a new loan", () => {
  const principal: Entry = { id: "old", kind: "legacy", amount: "400000" };
  const paid: Entry = {
    id: "p",
    kind: "pay",
    ref: "old",
    day: jan,
    amount: "400000",
  };
  expect(current([debt, principal]).date).toBeUndefined();
  const settled = [debt, principal, paid];
  expect(current(settled).status).toBe("reached");
  const rows: Entry[] = [
    ...settled,
    { id: "new", kind: "loan", day: feb, amount: "200000" },
  ];
  expect(current(rows).date).toBe("2027-03-29");
  expect(
    current([{ ...debt, expected: "500000" }, ...rows.slice(1)]).status,
  ).toBe("unavailable");
});

it("requires complete readings, ignores starting membership, and reflects losses and completion", () => {
  const group: Entry = { id: "g", goal: members.id, kind: "group" };
  const read = (count: number, day: string): Entry => ({
    id: day,
    goal: members.id,
    kind: "reading",
    ref: "g",
    count,
    day,
  });
  const start = [members, group, read(10000, "2027-01-01")];
  expect(current(start).status).toBe("unavailable");
  const rows = [...start, read(55000, jan)];
  expect(current(rows).date).toBe(shift(feb, 58));
  expect(current([...rows, read(40000, feb)]).date).toBe(shift(feb, 116));
  expect(current([...rows, read(9000, feb)]).status).toBe("unavailable");
  expect(current([...rows, read(100000, feb)]).status).toBe("reached");
  expect(current([...rows, { ...group, id: "g2" }]).status).toBe("unavailable");
});

it("replays only revisions known at the Casablanca close even after backdated corrections and removal", () => {
  const id = randomUUID();
  const row = (stamp: string, amount: string, removed = 0) =>
    ({
      id: 1,
      entity_key: id,
      entry_type: "earned",
      details: { name: "دخل" },
      year_number: 2027,
      day: jan,
      amount_centimes: amount,
      removed,
      stamp,
    }) as RowDataPacket;
  const revisions = [
    row(jan + " 19:00:00", "400000"),
    row(jan + " 23:00:00", "400001"),
    row("2027-02-01 00:00:00", "700000"),
    row("2027-03-01 00:00:00", "700000", 1),
  ];
  const at = (day: string) =>
    entriesAtClose(new Map([[2027, revisions]]), 2027, day);
  expect(at(jan)[0]?.amount).toBe(
    localDay(new Date(jan + "T23:00Z")) === jan ? "400001" : "400000",
  );
  expect(at(feb)[0]?.amount).toBe("700000");
  expect(at("2027-03-31")).toEqual([]);
});
