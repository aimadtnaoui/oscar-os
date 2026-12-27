import { expect } from "vitest";
import { snapshot, status, versionAt, type Change } from "../shared/discipline";
import { history, days } from "../server/src/discipline/schema";
import type { createDatabase } from "../server/src/database/database";

export async function checkDiscipline(
  send: (path: string, body: unknown, source?: string) => Promise<Response>,
  reader: ReturnType<typeof createDatabase>,
  setDay: (day: string) => void,
) {
  const year = 2027;
  expect(
    (await send("discipline", { year }, "https://other.invalid")).status,
  ).toBe(403);
  const open = async () =>
    snapshot.parse(await (await send("discipline", { year })).json());
  const [first, other] = await Promise.all([open(), open()]);
  expect(first).toEqual(other);
  expect(first.habits).toHaveLength(5);
  let journal = first;
  const submit = (change: Change) =>
    send("discipline", {
      year,
      today: journal.today,
      revision: journal.revision,
      change,
    });
  const save = async (change: Change) => {
    const r = await submit(change);
    expect(r.status).toBe(200);
    journal = snapshot.parse(await r.json());
  };
  const create = { kind: "create", name: "اختبار", mask: 127 } as const;
  expect((await submit({ ...create, mask: 0 })).status).toBe(400);
  const race = await Promise.all([submit(create), submit(create)]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  journal = await open();
  expect(journal.habits).toHaveLength(6);
  expect((await submit({ ...create, name: "  اختبار " })).status).toBe(409);
  const habit = () => journal.habits.at(-1)!;
  const id = habit().id;
  const mark = { kind: "mark", id, day: "2027-01-04", done: true } as const;
  for (const day of ["2026-12-31", "2027-01-03", "2027-01-05", "2027-02-29"])
    expect((await submit({ ...mark, day })).status).toBe(400);
  await save(mark);
  const revision = journal.revision;
  await save(mark);
  expect(journal.revision).toBe(revision);
  const edit = { kind: "edit", id, name: "تعديل", mask: 2 } as const;
  await save(edit);
  await save({ ...edit, mask: 4 });
  expect(versionAt(habit(), mark.day)).toMatchObject({
    name: "تعديل",
    mask: 127,
  });
  expect(versionAt(habit(), "2027-01-05").mask).toBe(4);
  setDay("2027-01-06");
  expect((await submit({ ...mark, done: false })).status).toBe(409);
  journal = await open();
  expect((await submit({ ...mark, day: "2027-01-05" })).status).toBe(400);
  await save({ kind: "remove", id });
  await save({ ...mark, day: journal.today });
  setDay("2027-01-13");
  journal = await open();
  expect(status(habit(), journal.today, journal.today)).toBe("outside");
  expect((await submit({ ...mark, day: journal.today })).status).toBe(400);
  expect((await submit(edit)).status).toBe(400);
  await save({ ...mark, done: false });
  expect(habit().done).toEqual(["2027-01-06"]);
  expect(await open()).toEqual(journal);
  await reader.withSession(async (db) => {
    const audit = await db.select().from(history).orderBy(history.id);
    expect(
      audit.filter((a) => a.habitId === id).map((a) => a.operation),
    ).toEqual([
      "create",
      "complete",
      "edit",
      "edit",
      "remove",
      "complete",
      "undo",
    ]);
    expect(await db.select().from(days).orderBy(days.day)).toEqual([
      { habitId: id, day: mark.day, completed: 0 },
      { habitId: id, day: "2027-01-06", completed: 1 },
    ]);
  });
}
