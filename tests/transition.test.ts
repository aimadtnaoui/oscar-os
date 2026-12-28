import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { nextYear } from "../server/src/annual/transition";
import { bookSchema, input, type Entry } from "../shared/annual/model";
import { balance, payslips } from "../shared/annual/money";
import { report } from "../shared/annual/reports";

it("carries a signed exact opening once across idle years without adding flows or copying goals", () => {
  const day = "2027-12-31";
  const loan = { id: randomUUID(), kind: "loan" as const, day, amount: "500" };
  const prior: Entry[] = [
    { id: randomUUID(), kind: "goal", mode: "purchase", art: "car" },
    { id: randomUUID(), kind: "cost", day, amount: "9007199254740993" },
    loan,
    { id: randomUUID(), kind: "pay", day, ref: loan.id, amount: "500" },
  ];
  const manual: Entry = {
    id: randomUUID(),
    kind: "opening",
    amount: "1200",
    day: "2028-01-01",
  };
  const second = nextYear(prior, 2028, [manual]);
  expect(second).toHaveLength(1);
  const entries = nextYear(second, 2029, []);
  const book = bookSchema.parse({
    year: 2029,
    entries,
    today: "2029-01-01",
    revision: 1,
    initialized: false,
  });
  expect(book.entries).toHaveLength(1);
  const totals = balance(book.entries);
  expect(totals).toMatchObject({
    cash: -9007199254740993n,
    earned: 0n,
    spent: 0n,
    debt: 0n,
  });
  expect(report(totals.ledger, "2029", 0n, book.today)).toMatchObject({
    incoming: 0n,
    outgoing: 0n,
    points: [{ cash: totals.cash }],
  });
  expect(
    input.safeParse({
      year: 2029,
      revision: 1,
      request: randomUUID(),
      put: { ...manual, carriedFrom: 2027 },
    }).success,
  ).toBe(false);
});

it("retains the last wage and just the remaining arrears after the contract ends", () => {
  const staff: Entry = {
    id: randomUUID(),
    kind: "staff",
    day: "2027-12-01",
    end: "2028-01-31",
    due: 1,
    amount: "310",
    goal: randomUUID(),
  };
  const ref = staff.id;
  const previous: Entry[] = [
    staff,
    {
      id: randomUUID(),
      kind: "wage",
      ref,
      amount: "620",
      day: "2027-12-31",
      due: 29,
    },
  ];
  const partial: Entry = {
    id: randomUUID(),
    kind: "salary",
    ref,
    month: "2027-12",
    day: "2028-01-05",
    amount: "300",
  };
  const second = nextYear(previous, 2028, [partial]);
  expect(payslips(second, 2028)).toMatchObject([
    { total: 320n, left: 20n },
    { total: 620n, due: "2028-01-29" },
  ]);
  const third = nextYear(second, 2029, [
    { ...partial, id: randomUUID(), day: "2029-01-01", amount: "20" },
    {
      ...partial,
      id: randomUUID(),
      day: "2029-01-02",
      month: "2028-01",
      amount: "620",
    },
  ]);
  expect(payslips(third, 2029)).toMatchObject([{ left: 0n }, { left: 0n }]);
  expect(balance(third)).toMatchObject({ spent: 640n, cash: -940n });
  expect(nextYear(third, 2030, []).map((e) => e.kind)).toEqual(["opening"]);
});
