import type { Album } from "../../../shared/album.js";
import { mad } from "../../../shared/dirham.js";
import { localDay } from "../../../shared/discipline.js";
import {
  standardGoals,
  coreTitles,
  lastMonth,
  firstMonth,
  adjacent,
} from "../../../shared/monthly.js";
import { retiredOccasion } from "../../../shared/annual/model.js";
import { decodePlan } from "../monthly/store.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { kinds, type Kind, type Entry } from "../../../shared/annual/model.js";
import type { Of } from "../../../shared/vault.js";
import {
  ranking,
  type SearchInput,
  type Target,
  type Section,
} from "../../../shared/search.js";

type Context = {
  c: PoolConnection;
  today: string;
  input: SearchInput;
  add: ReturnType<typeof ranking<Target>>["add"];
  stopped: () => boolean;
};
type Adapter = {
  sections: readonly Section[];
  run: (context: Context) => Promise<void>;
};
// MariaDB can return JSON-checked TEXT as an object, MySQL as a string.
function decode<T>(value: string | T): T {
  return typeof value === "string" ? JSON.parse(value) : value;
}
const text = (...fields: (string | undefined)[]) =>
  fields.filter(Boolean).join(" · ");

// Cursor batches bound memory even when a story approaches the document limit.
// The search phrase never enters SQL or driver diagnostics.
async function scan(
  { c, stopped }: Context,
  sql: string,
  values: (number | string)[],
  read: (row: RowDataPacket) => void,
  order?: "e.change_id" | "created_at",
  batch = 256,
) {
  const size = order === "created_at" ? 16 : batch;
  let position: number | string = order === "created_at" ? "1000-01-01" : 0;
  let cursor = "";
  const by = order ? order + ",search_id" : "search_id";
  while (!stopped()) {
    const [rows] = await c.execute<RowDataPacket[]>(
      { sql: sql + " ORDER BY " + by + " LIMIT " + size, timeout: 5000 },
      [...values, ...(order ? [position, position] : []), cursor],
    );
    for (const row of rows) read(row);
    if (rows.length < size) return;
    cursor = rows.at(-1)!.search_id;
    if (order) position = rows.at(-1)!.sort_key;
  }
}

const annualKinds = {
  goals: [
    "goal",
    "group",
    "reading",
    "platform",
    "task",
    "occurred",
    "metric",
    "measure",
    "routine",
    "want",
    "owned",
    "treatment",
  ],
  debts: ["legacy", "loan", "pay"],
  finance: [
    "opening",
    "earned",
    "gift",
    "cost",
    "reserve",
    "release",
    "buy",
    "aid",
    "item",
    "sale",
    "staff",
    "wage",
    "advance",
    "salary",
    "bonus",
    "commitment",
    "settle",
  ],
} satisfies Record<string, Kind[]>;
type AnnualSection = keyof typeof annualKinds;
const annualSections = Object.keys(annualKinds) as AnnualSection[];
const annual: Adapter = {
  sections: annualSections,
  async run(ctx) {
    const { section, year } = ctx.input;
    const allowed = new Map<Kind, AnnualSection>();
    for (const area of annualSections)
      if (!section || section === area)
        for (const k of annualKinds[area]) allowed.set(k, area);
    // Read original entries only (no derived carry balances), including the
    // tombstone in the latest-revision check so deletion cannot resurrect a row.
    await scan(
      ctx,
      `SELECT e.change_id sort_key,e.entity_key search_id,c.year_number,e.entry_type,e.details,
      CASE WHEN c.year_number=2027 AND e.entry_type IN ('task','occurred') THEN
        (SELECT parent.details FROM annual_entries parent JOIN annual_changes pc ON pc.id=parent.change_id
        WHERE parent.entity_key=e.goal_key AND pc.year_number=2027 AND parent.entry_type='goal'
        ORDER BY parent.change_id DESC LIMIT 1) END AS parent_goal,
      CAST(e.event_day AS CHAR) event_date,CAST(e.amount_centimes AS CHAR) cents
      FROM annual_entries e JOIN annual_changes c ON c.id=e.change_id
      WHERE e.removed=0 AND e.entry_type IN (${[...allowed.keys()].map(() => "?").join(",")})
      ${year ? "AND c.year_number=?" : ""}
      AND NOT EXISTS (SELECT 1 FROM annual_entries n JOIN annual_changes nc ON nc.id=n.change_id
        WHERE n.entity_key=e.entity_key AND n.change_id>e.change_id AND nc.year_number=c.year_number)
      AND (e.change_id>? OR (e.change_id=? AND e.entity_key>?))`,
      [...allowed.keys(), ...(year ? [year] : [])],
      (r) => {
        const k = r.entry_type as Kind,
          area = allowed.get(k);
        if (!area) return;
        const d: Partial<Entry> = decode(r.details);
        if (
          (k === "goal" && retiredOccasion(d, r.year_number)) ||
          (r.parent_goal &&
            retiredOccasion(decode(r.parent_goal), r.year_number))
        )
          return;
        const amount = r.cents ? mad(r.cents) : "";
        ctx.add(
          { section: area, id: r.search_id, year: r.year_number },
          {
            title: d.name || d.category || kinds[k],
            text: text(
              kinds[k],
              d.name ? d.category : undefined,
              d.note,
              d.role,
              d.model,
              amount,
              r.event_date,
              d.deadline,
              d.month,
            ),
          },
        );
      },
      "e.change_id",
    );
  },
};

const habits: Adapter = {
  sections: ["habits"],
  async run(ctx) {
    const { year } = ctx.input;
    await scan(
      ctx,
      `SELECT h.id search_id,YEAR(h.starts_on) first_year,
      (SELECT v.name FROM habit_versions v WHERE v.habit_id=h.id ${year ? "AND v.effective_on<=?" : ""}
       ORDER BY v.effective_on DESC,v.id DESC LIMIT 1) title
      FROM habits h WHERE h.deleted_at IS NULL AND h.last_day IS NULL
      ${year ? "AND EXISTS(SELECT 1 FROM workspace_years WHERE year_number=?)" : ""}
      AND h.id>CAST(? AS UNSIGNED)`,
      year ? [year + "-12-31", year] : [],
      (r) => {
        if (r.title)
          ctx.add(
            {
              section: "habits",
              id: String(r.search_id),
              ...(year ? { year } : {}),
            },
            { title: r.title, text: "منذ " + r.first_year },
          );
      },
    );
  },
};
const reminders: Adapter = {
  sections: ["reminders"],
  async run(ctx) {
    const { year } = ctx.input;
    await scan(
      ctx,
      `SELECT reminder_id search_id,title,note,local_at FROM personal_reminders
      WHERE active=1 ${year ? "AND local_at LIKE ?" : ""} AND reminder_id>?`,
      year ? [year + "-%"] : [],
      (r) => {
        ctx.add(
          {
            section: "reminders",
            id: r.search_id,
            year: Number(r.local_at.slice(0, 4)),
          },
          { title: r.title, text: text(r.note, r.local_at.replace("T", " ")) },
        );
      },
    );
  },
};

const months = new Intl.DateTimeFormat("ar-MA", {
  month: "long",
  timeZone: "UTC",
});
type Library = "moments" | "ideas";
const names = (list: { name: string }[]) => list.map((f) => f.name);
function library(section: Library): Adapter {
  return {
    sections: [section],
    async run(ctx) {
      const { year } = ctx.input;
      const independent = section === "ideas";
      if (year && independent) return;
      let labels: Record<string, string> = {};
      if (independent) {
        const [tags] = await ctx.c.execute<RowDataPacket[]>(
          "SELECT payload FROM vault_records WHERE section_name=? AND record_key=?",
          [section, "tags-" + section],
        );
        if (tags[0]) labels = decode<Of<"tags">>(tags[0].payload).labels;
      }
      if (section === "moments")
        await scan(
          ctx,
          "SELECT record_key search_id,payload FROM vault_records WHERE section_name='album' AND record_key LIKE ? AND record_key>?",
          [year ? "album-" + year + "-%" : "%"],
          (r) => {
            const album = decode<Album>(r.payload);
            for (const p of album.photos)
              if (!p.trash && !p.hidden)
                ctx.add(
                  { section, id: r.search_id + "/" + p.id, year: album.year },
                  { title: p.name, text: p.caption ?? "" },
                );
          },
          undefined,
          8,
        );
      // Bind a registry constant, never the user-supplied section. No files,
      // encrypted partitions, keys, or deleted partitions are read.
      await scan(
        ctx,
        `SELECT CAST(created_at AS CHAR) sort_key,record_key search_id,payload FROM vault_records FORCE INDEX (vault_section)
      WHERE section_name=? ${year ? "AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.year'))=?" : ""}
      AND (created_at>? OR (created_at=? AND record_key>?))`,
        [section, ...(year ? [String(year)] : [])],
        (r) => {
          const d: Of<"story" | "page" | "volume" | "idea" | "wish" | "tags"> =
            decode(r.payload);
          switch (d.kind) {
            case "story":
            case "page": {
              const story = d.kind === "story";
              const month = story
                ? months.format(Date.UTC(2000, d.month - 1, 1))
                : "";
              ctx.add(
                { section, id: r.search_id, year: d.year },
                {
                  title: story
                    ? "ذكريات " + month + " " + d.year
                    : d.title || "لوحة " + d.year,
                  text: text(
                    story ? d.story : "",
                    ...d.layers.map((l) => (l.type === "text" ? l.text : "")),
                    ...names(d.photos),
                  ),
                },
              );
              break;
            }
            case "volume":
              ctx.add(
                { section, id: r.search_id, year: d.year },
                {
                  title:
                    (section === "moments" ? "ذكريات " : "لوحة رؤيتي ") +
                    d.year,
                  text: text(d.cover?.name, ...names(d.pdfs)),
                },
              );
              break;
            case "idea":
            case "wish":
              ctx.add(
                { section, id: r.search_id },
                {
                  title: d.title,
                  text: text(
                    Object.hasOwn(labels, d.category)
                      ? labels[d.category]
                      : d.category,
                    d.description,
                    d.notes,
                    ...(d.kind === "idea"
                      ? [
                          d.stage,
                          d.priority,
                          ...names(d.files),
                          ...names(d.pictures),
                        ]
                      : [d.picture?.name]),
                  ),
                },
              );
          }
        },
        "created_at",
      );
    },
  };
}
const monthly: Adapter = {
  sections: ["monthly"],
  run(ctx) {
    const year = ctx.input.year;
    const limit = lastMonth(ctx.today);
    const start = year ? year + "-01" : firstMonth;
    let jan = false;
    for (
      let m = start;
      m <= limit && (!year || m.startsWith(year + "-")) && !ctx.stopped();
    ) {
      for (const [key, title] of Object.entries(coreTitles))
        ctx.add(
          { section: "monthly", year: +m.slice(0, 4), id: m + "/core-" + key },
          { title, text: m },
        );
      if (m === limit) break;
      m = adjacent(m, true);
    }
    return scan(
      ctx,
      "SELECT month_key AS search_id,payload FROM monthly_plans WHERE " +
        (year ? "month_key BETWEEN ? AND ? AND " : "") +
        "month_key>?",
      year ? [year + "-01", year + "-12"] : [],
      (r) => {
        const month: string = r.search_id,
          plan = standardGoals(month, decodePlan(r.payload));
        if (month === firstMonth) jan = true;
        const target = (key: string): Target => ({
          section: "monthly",
          year: +month.slice(0, 4),
          id: month + "/" + key,
        });
        for (const g of plan.goals)
          ctx.add(target(g.id), {
            title: g.title,
            text: text(month, g.unit, g.note, ...g.logs.map((l) => l.note)),
          });
        const v = plan.review;
        if (v)
          ctx.add(target("review"), {
            title: "مراجعة " + month,
            text: text(v.achievements, v.reasons, v.lessons, v.improvements),
          });
      },
      undefined,
      12,
    ).then(() => {
      if (!jan && (!year || year === 2027))
        for (const g of standardGoals(firstMonth, { goals: [], review: null })
          .goals)
          ctx.add(
            { section: "monthly", year: 2027, id: firstMonth + "/" + g.id },
            { title: g.title, text: firstMonth },
          );
    });
  },
};
export const registry: Adapter[] = [
  monthly,
  annual,
  habits,
  reminders,
  library("moments"),
  {
    sections: ["achievements"],
    async run(ctx) {
      await scan(
        ctx,
        "SELECT record_key search_id,payload FROM vault_records WHERE section_name='achievements'" +
          (ctx.input.year
            ? " AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.day')) LIKE ?"
            : "") +
          " AND record_key>?",
        ctx.input.year ? [ctx.input.year + "-%"] : [],
        (r) => {
          const d = decode<Of<"achievement">>(r.payload);
          const year = Number(d.day.slice(0, 4));
          if (!ctx.input.year || ctx.input.year === year)
            ctx.add(
              { section: "achievements", id: d.id, year },
              {
                title: d.title,
                text: text(
                  d.category,
                  d.description,
                  d.day,
                  ...names(d.pictures),
                ),
              },
            );
        },
      );
    },
  },
  library("ideas"),
];

export async function search(
  c: PoolConnection,
  input: SearchInput,
  stopped = () => false,
  today = localDay(new Date()),
  unlocked = false,
) {
  const { add, results } = ranking<Target>(input.query);
  for (const adapter of registry) {
    if (stopped()) break;
    if (!unlocked && adapter.sections.includes("moments")) continue;
    if (!input.section || adapter.sections.includes(input.section))
      await adapter.run({ c, input, add, stopped, today });
  }
  return results();
}
