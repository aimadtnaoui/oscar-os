import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { bookSchema, type Change, type Entry } from "../shared/annual/model";
import { balance } from "../shared/annual/money";
export async function checkAnnual(
  send: (path: string, body?: unknown, source?: string) => Promise<Response>,
) {
  const year = 2027,
    day = "2027-01-03";
  const open = async () =>
    bookSchema.parse(await (await send("annual", { year })).json());
  expect((await send("annual", { year }, "https://other.invalid")).status).toBe(
    403,
  );
  let book = await open();
  const post = (
    change: Change,
    request = randomUUID(),
    revision = book.revision,
  ) => send("annual", { year, revision, request, ...change });
  const save = async (change: Change) => {
    const r = await post(change);
    expect(r.status).toBe(200);
    book = bookSchema.parse(await r.json());
  };
  const goal: Entry = {
    kind: "goal",
    mode: "purchase",
    area: "main",
    id: randomUUID(),
    name: "اختبار",
    amount: "1100",
  };
  const prior: Entry = {
    kind: "gift",
    id: randomUUID(),
    amount: "101",
    day,
    name: "gift",
  };
  await save({ put: prior });
  const colliding = {
    initial: [goal, { ...goal, area: "life" as const, id: prior.id }],
  };
  expect((await post(colliding)).status).toBe(422);
  expect((await open()).entries).toEqual([prior]);
  await save({ remove: prior.id });
  expect((await post(colliding)).status).toBe(422);
  expect((await open()).entries).toEqual([]);
  await save({ initial: [goal] });
  const occasion: Entry = {
    kind: "goal",
    mode: "event",
    id: randomUUID(),
    area: "life",
    month: "2027-12",
    name: "الخطوبة",
  };
  expect((await post({ put: occasion })).status).toBe(422);
  expect((await open()).revision).toBe(book.revision);
  const income: Entry = {
    id: randomUUID(),
    kind: "earned",
    name: "اختبار",
    amount: "9007199254740993",
    day,
  };
  const revision = book.revision;
  const key = randomUUID();
  const repeat = () => post({ put: income }, key, revision);
  const responses = await Promise.all([repeat(), repeat()]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  book = await open();
  expect(book.entries).toHaveLength(2);
  expect(balance(book.entries).earned).toBe(9007199254740993n);
  expect(
    (await post({ put: { ...income, amount: "99" } }, key, revision)).status,
  ).toBe(422);
  expect((await post({ put: income }, randomUUID(), revision)).status).toBe(
    409,
  );
  await save({ put: { ...income, amount: "1200" } });
  const reserved: Entry = {
    id: randomUUID(),
    kind: "reserve",
    goal: goal.id,
    amount: "1100",
    day,
  };
  await save({ put: reserved });
  expect((await post({ remove: goal.id })).status).toBe(422);
  expect(
    (await post({ put: { ...reserved, id: randomUUID(), amount: "101" } }))
      .status,
  ).toBe(422);
  const buy: Entry = {
    ...reserved,
    kind: "buy",
    id: randomUUID(),
    amount: "1050",
  };
  await save({ put: buy });
  expect(balance(book.entries)).toMatchObject({
    cash: 150n,
    free: 150n,
    assigned: 0n,
    spent: 1050n,
  });
  expect((await post({ put: { ...buy, id: randomUUID() } })).status).toBe(422);
  await save({ put: { ...buy, amount: "1300" } });
  expect(balance(book.entries).free).toBe(-100n);
  const history = await (
    await send("annual", { year, history: buy.id })
  ).json();
  expect(history.map((row: { entry: Entry }) => row.entry.amount)).toEqual([
    "1050",
    "1300",
  ]);
  const image = randomUUID();
  const jpeg = Buffer.concat([
    Buffer.from([255, 216, 255]),
    Buffer.alloc(60),
    Buffer.from([255, 217]),
  ]);
  const upload = async (bytes: Buffer) =>
    post(
      { put: { ...goal, photo: image }, jpeg: bytes.toString("base64") },
      image,
    );
  const before = book;
  expect((await upload(jpeg.subarray(0, 48))).status).toBe(422);
  expect(await open()).toEqual(before);
  expect((await upload(jpeg)).status).toBe(200);
  const photo = await send("annual/image/" + image);
  expect(photo.headers.get("cache-control")).toContain("no-store");
  expect(Buffer.from(await photo.arrayBuffer())).toEqual(jpeg);
  book = await open();
  await save({ remove: goal.id });
  expect(balance((await open()).entries).cash).toBe(-100n);
  expect((await post({ initial: [goal] })).status).toBe(422);
  const gift: Entry = {
    id: randomUUID(),
    kind: "gift",
    name: "one-time",
    day,
    time: "10:30",
    amount: "500",
  };
  await save({ put: gift });
  expect(book.catalog?.sources).not.toContain(gift.name);
  const cost: Entry = {
    id: randomUUID(),
    kind: "cost",
    name: "example",
    category: "monthly sample",
    day,
    time: "11:00",
    amount: "300",
  };
  const request = randomUUID(),
    version = book.revision;
  for (let i = 0; i < 2; i++)
    expect(
      (await post({ put: cost, remember: true }, request, version)).status,
    ).toBe(200);
  book = await open();
  expect(
    book.catalog?.categories.filter((n) => n === cost.category),
  ).toHaveLength(1);
  expect(balance(book.entries).cash).toBe(100n);
  await save({
    label: { list: "categories", name: cost.category!, visible: false },
  });
  expect(book.catalog?.categories).not.toContain(cost.category);
  expect(book.entries.find((e) => e.id === cost.id)).toEqual(cost);
  await save({
    put: { ...gift, time: "11:30", amount: "450" },
    remember: true,
  });
  expect(
    balance(book.entries)
      .ledger.slice(-2)
      .map((m) => m.cash),
  ).toEqual([-400n, 50n]);
  await save({ remove: cost.id });
  expect(balance((await open()).entries).cash).toBe(350n);
  expect(
    (await (await send("annual", { year, history: cost.id })).json()).map(
      (v: { removed: boolean }) => v.removed,
    ),
  ).toEqual([false, true]);
  expect(
    (await post({ put: { ...gift, kind: "opening", id: randomUUID() } }))
      .status,
  ).toBe(422);
  expect((await post({ put: { ...gift, time: "25:30" } })).status).toBe(400);
  return image;
}
