import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { bookSchema, type Change, type Entry } from "../shared/annual/model";
import { balance, payslips } from "../shared/annual/money";
import { overview, pinnedGoals } from "../shared/annual/dashboard";
import { workspace, type Settings } from "../shared/workspace";

export async function checkTransition(
  send: (path: string, body: unknown) => Promise<Response>,
  settings: Settings,
) {
  const open = async () =>
    bookSchema.parse(
      await (await send("annual", { year: settings.activeYear })).json(),
    );
  let book = await open();
  async function select(activeYear: number) {
    const response = await send("settings", { ...settings, activeYear });
    settings = workspace.parse(await response.json()).settings;
    book = await open();
  }
  async function save(
    change: Change,
    status = 200,
    request = randomUUID(),
    revision = book.revision,
  ) {
    const response = await send("annual", {
      year: book.year,
      revision,
      request,
      ...change,
    });
    expect(response.status).toBe(status);
    if (status === 200) book = bookSchema.parse(await response.json());
  }
  const day = "2027-12-01";
  const team: Entry = {
    id: randomUUID(),
    kind: "goal",
    name: "Team",
    mode: "team",
    area: "work",
    count: 1,
  };
  const target: Entry = {
    id: randomUUID(),
    kind: "goal",
    name: "Cash",
    mode: "income",
    area: "finance",
    amount: "1000",
  };
  const debt: Entry = {
    id: randomUUID(),
    kind: "loan",
    day,
    amount: "1000",
    name: "Test",
    note: "Loan",
    contact: "test",
  };
  const staff: Entry = {
    id: randomUUID(),
    kind: "staff",
    day,
    name: "Staff",
    role: "Test",
    goal: team.id,
    due: 31,
    amount: "310",
  };
  await save({ put: target });
  await save({ put: team });
  await save({ put: staff });
  await save({ put: debt });
  await save({
    put: { kind: "pay", id: randomUUID(), day, ref: debt.id, amount: "250" },
  });
  await save({
    put: {
      kind: "advance",
      id: randomUUID(),
      day,
      ref: staff.id,
      goal: team.id,
      month: "2027-12",
      amount: "100",
    },
  });
  await save({ pins: [team.id] });
  await save({ pins: [] });
  expect(pinnedGoals(book)).toEqual([]);
  await save({ remove: team.id }, 422);

  await select(2028);
  expect(book.initialized).toBe(false);
  expect(book.entries).toHaveLength(3);
  expect(book.entries.find((e) => e.id === debt.id)).toMatchObject({
    kind: "legacy",
    amount: "750",
    name: "Test",
    contact: "test",
  });
  expect(balance(book.entries)).toMatchObject({
    cash: 1000n,
    earned: 0n,
    spent: 0n,
    debt: 750n,
  });
  expect(await open()).toEqual(book);
  await save({ remove: debt.id }, 422);
  await save(
    {
      put: {
        id: randomUUID(),
        kind: "opening",
        amount: "1000",
        day: "2028-01-01",
      },
    },
    422,
  );
  const second = { ...target, id: randomUUID(), area: "life" as const };
  await save({ initial: [target, second] }, 422);
  await save({ initial: [target] });
  await save({ put: second }, 422);
  await save({ put: { ...target, amount: "2000" } });
  expect(overview(book).percent).toBe(50);
  const payment = {
    put: {
      kind: "pay" as const,
      id: randomUUID(),
      ref: debt.id,
      amount: "500",
      day: "2028-01-05",
    },
  };
  const key = randomUUID(),
    revision = book.revision;
  await save(payment, 200, key, revision);
  await save(payment, 200, key, revision);
  expect(balance(book.entries)).toMatchObject({ cash: 500n, debt: 250n });
  const salary = {
    id: randomUUID(),
    kind: "salary" as const,
    ref: staff.id,
    amount: "210",
    day: "2028-01-05",
    month: "2027-12",
  };
  await save({ put: salary });
  expect(payslips(book.entries, 2028)[0]).toMatchObject({
    left: 0n,
    paid: 310n,
    advance: 100n,
  });
  await save({ put: { ...salary, id: randomUUID() } }, 422);
  const stale = book.revision;
  await select(2027);
  expect(balance(book.entries)).toMatchObject({ cash: 1000n, debt: 750n });
  await save({ put: { ...debt, amount: "749" } }, 422);
  await save({ remove: debt.id }, 422);
  await save({ put: { ...debt, amount: "800" } });
  await save({ put: { ...staff, amount: "309" } }, 422);
  await save({ put: { ...staff, end: "2028-01-31" } });
  await save({ remove: team.id }, 422);
  await select(2028);
  await save({ pins: [] }, 409, randomUUID(), stale);
  expect(balance(book.entries)).toMatchObject({
    cash: 90n,
    debt: 50n,
    spent: 210n,
    earned: 0n,
  });
  await save({
    put: {
      ...salary,
      id: randomUUID(),
      month: "2028-01",
      amount: "310",
      day: "2028-02-01",
    },
  });
  await select(2027);
  await save({ remove: team.id });
  expect(book.entries.some((e) => e.id === team.id)).toBe(false);
  expect(book.entries).toContainEqual({ ...staff, end: "2028-01-31" });
  await select(2028);
  expect(balance(book.entries).cash).toBe(-220n);
  expect(payslips(book.entries, 2028).every((s) => !s.left)).toBe(true);
}
