import { expect, it } from "vitest";
import { Blocked, Timeline, conflict } from "../client/src/history/engine";
it("bounds history, reuses neighbouring revisions, branches and drops late saves on logout", async () => {
  const t = new Timeline();
  let server = 0;
  const save = () =>
    t.begin()({
      scope: "book",
      before: server,
      after: ++server,
      async run(_, revision) {
        if (revision !== server) throw new Blocked(conflict);
        return ++server;
      },
    });
  for (let i = 0; i < 51; i++) save();
  for (let i = 0; i < 50; i++) expect(await t.apply(false)).toBe("book");
  expect(t.available(false)).toBe(false);
  for (let i = 0; i < 49; i++) expect(await t.apply(true)).toBe("book");
  save();
  expect(t.available(true)).toBe(false);
  const finish = t.begin();
  t.clear();
  finish({ scope: "book", before: 1, after: 2, run: async () => 3 });
  expect(t.available(false)).toBe(false);
});
it("does not bridge foreign edits, skip a conflict or allocate a new retry ID", async () => {
  const t = new Timeline();
  const requests: string[] = [];
  t.begin()({
    scope: "cash",
    before: 0,
    after: 1,
    async run(_, revision, id) {
      requests.push(id);
      if (revision !== 4) throw new Blocked(conflict);
      return 5;
    },
  });
  t.begin()({ scope: "cash", before: 2, after: 3, run: async () => 4 });
  await t.apply(false);
  await t.apply(false);
  expect(t.error).toBe(conflict);
  expect(t.available(false)).toBe(true);
  await t.apply(false);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
});
