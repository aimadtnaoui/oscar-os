import { expect, it } from "vitest";
import { fold, limit, ranking, sections, searchInput } from "../shared/search";
import { localSearch } from "../client/src/search/local";
import { registry } from "../server/src/search/registry";

it("matches Arabic, Darija, digits and English and ranks exact titles ahead of snippets", () => {
  expect(fold("إِنْجَاز آلـي ٢٠٢٧")).toBe("انجاز الي 2027");
  const ranked = ranking<{ id: string }>("ابريل DEsign");
  for (let i = 0; i < 60; i++)
    ranked.add(
      { id: String(i) },
      { title: "أوراق", text: "بغيت ".repeat(100) + "Design ديال أبريل" },
    );
  ranked.add({ id: "best" }, { title: "أبرِيل Design", text: "" });
  const hits = ranked.results();
  expect(hits).toHaveLength(limit);
  expect(hits[0]?.id).toBe("best");
  expect(hits[1]?.excerpt).toContain("Design ديال أبريل");
});
it("registers exactly the allowed server scopes and rejects private or extra fields", () => {
  expect(registry.flatMap((a) => a.sections).sort()).toEqual(
    Object.keys(sections).sort(),
  );
  for (const body of [
    { section: "security" },
    { section: "security_bin" },
    { fields: ["password"] },
    { query: "ـ  " },
    { year: 0 },
    { query: "x".repeat(101) },
  ])
    expect(searchInput.safeParse({ query: "test", ...body }).success).toBe(
      false,
    );
});
it("does not even read secret fields, file contents or trashed metadata", () => {
  const item = {
    id: "a",
    title: "حِساب",
    folder: "العمل",
    category: "تصميم",
    trashed: false,
    files: [
      {
        name: "brief.pdf",
        get content(): never {
          throw Error();
        },
      },
    ],
    get fields(): never {
      throw Error();
    },
  };
  const trash = {
    id: "b",
    trashed: true,
    folder: "",
    category: "",
    files: [],
    get title(): never {
      throw Error();
    },
  };
  for (const term of ["حساب", "العمل", "تصميم", "BRIEF"]) {
    const results = localSearch([item, trash], term);
    expect(results).toEqual([
      { id: "a", title: item.title, excerpt: "العمل · تصميم · brief.pdf" },
    ]);
  }
  expect(localSearch([item], "password")).toEqual([]);
});
