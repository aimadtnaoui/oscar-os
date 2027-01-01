import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { engines, isolatedDatabase } from "./isolated";
import { search } from "../server/src/search/registry";
import { sections } from "../shared/search";

it("uses current originals across years and excludes removed, cancelled and encrypted rows", async () => {
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  try {
    await isolated.bootstrap();
    await isolated.db.withSession(async (_, c) => {
      await c.execute(
        "INSERT INTO workspace_years(year_number) VALUES (2027),(2028)",
      );
      await c.execute("INSERT INTO habits(starts_on) VALUES ('2027-02-01')");
      await c.execute(
        "INSERT INTO habit_versions(habit_id,effective_on,name,weekdays) VALUES(1,'2027-02-01','مُراجعة',127),(1,'2028-01-01','مراجعة جديدة',127)",
      );
      await c.execute(
        "INSERT INTO personal_reminders(reminder_id,title,note,local_at,active) VALUES(?,'تذكير','مراجعة','2027-04-01T16:00',1)",
        [randomUUID()],
      );
      async function entry(
        id: string,
        kind: string,
        year: number,
        name: string,
        removed = 0,
      ) {
        await c.execute(
          "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(?,?,?)",
          [year, randomUUID(), "a".repeat(64)],
        );
        await c.execute(
          "INSERT INTO annual_entries(change_id,entity_key,entry_type,amount_centimes,details,removed) VALUES(LAST_INSERT_ID(),?,?,9007199254740993,?,?)",
          [id, kind, JSON.stringify({ name, contact: "excluded" }), removed],
        );
      }
      const cost = randomUUID();
      await entry(cost, "cost", 2027, "مراجعة سابقة");
      await entry(randomUUID(), "goal", 2028, "مراجعة سنوية");
      await entry(randomUUID(), "legacy", 2027, "مراجعة الدين");
      const record = (section: string, key: string, payload: object) =>
        c.execute(
          "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES(?,?,1,?,?)",
          [key, section, randomUUID(), JSON.stringify(payload)],
        );
      for (const group of ["security", "security_bin", "security_purged"])
        await record(group, randomUUID(), {
          kind: "idea",
          title: "excluded",
          files: [],
          pictures: [],
        });
      await record("moments", "story-2027-2", {
        kind: "story",
        year: 2027,
        month: 2,
        story: "مُراجَعَة",
        photos: [],
        layers: [],
      });
      await record("vision", "page-" + randomUUID(), {
        kind: "page",
        year: 2028,
        title: "",
        photos: [],
        layers: [{ type: "text", text: "مراجعة" }],
      });
      await record("ideas", "tags-ideas", {
        kind: "tags",
        labels: { x: "مراجعة" },
      });
      await record("ideas", "idea-" + randomUUID(), {
        kind: "idea",
        title: "فكرة",
        category: "x",
        files: [],
        pictures: [],
      });
      await record("future", "wish-" + randomUUID(), {
        kind: "wish",
        title: "رغبة",
        notes: "مراجعة",
      });
      // Same timestamps force the secondary key cursor to disambiguate pages.
      for (let i = 0; i < 18; i++)
        await record("moments", "story-" + (2030 + i) + "-1", {
          kind: "story",
          year: 2030 + i,
          month: 1,
          story: "صفحات",
          photos: [],
          layers: [],
        });
      await c.execute(
        "UPDATE vault_records SET created_at='2027-01-01 01:02:03.123456' WHERE section_name='moments'",
      );
      const achievement = randomUUID();
      await record("achievements", "achievement-" + achievement, {
        id: achievement,
        kind: "achievement",
        day: "2027-01-01",
        title: "مراجعة الإنجازات",
        pictures: [],
      });
      expect(await search(c, { query: "صفحات", section: "moments" })).toEqual(
        [],
      );
      const pages = await search(
        c,
        { query: "صفحات", section: "moments" },
        undefined,
        undefined,
        true,
      );
      expect(pages).toHaveLength(18);
      expect(new Set(pages.map((h) => h.id)).size).toBe(18);
      await c.execute(
        "INSERT INTO monthly_plans(month_key,revision,request_key,payload) VALUES ('2027-04',1,?,?)",
        [
          randomUUID(),
          JSON.stringify({
            goals: [],
            review: {
              achievements: "",
              reasons: "",
              lessons: "",
              improvements: "",
              complete: false,
            },
          }),
        ],
      );
      const query = "مراجعة";
      expect(await search(c, { query, section: "habits", year: 2029 })).toEqual(
        [],
      );
      expect((await search(c, { query })).map((h) => h.section).sort()).toEqual(
        Object.keys(sections)
          .filter((s) => s !== "moments")
          .sort(),
      );
      expect(await search(c, { query: "excluded" })).toEqual([]);
      expect(
        (await search(c, { query, year: 2028 })).map((h) => h.section).sort(),
      ).toEqual(["goals", "habits"]);
      expect(
        (await search(c, { query, section: "habits", year: 2027 }))[0]?.title,
      ).toBe("مُراجعة");
      expect(
        (
          await search(c, { query: "90.071.992.547.409", section: "finance" })
        )[0]?.id,
      ).toBe(cost);
      await entry(cost, "cost", 2027, "مُصحّحة");
      expect(await search(c, { query: "سابقة" })).toEqual([]);
      expect(await search(c, { query: "مصححة" })).toHaveLength(1);
      await entry(cost, "cost", 2027, "مُصحّحة", 1);
      await c.execute(
        "UPDATE habits SET deleted_at=NOW(),last_day='2028-01-01' WHERE id=1",
      );
      await c.execute("UPDATE personal_reminders SET active=0 WHERE active=1");
      expect(await search(c, { query: "مصححة" })).toEqual([]);
      expect((await search(c, { query })).map((h) => h.section).sort()).toEqual(
        ["achievements", "debts", "goals", "ideas", "monthly"],
      );
    });
  } finally {
    await isolated.close();
  }
}, 90000);
