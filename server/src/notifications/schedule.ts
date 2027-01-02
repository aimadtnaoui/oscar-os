import { mad as money } from "../../../shared/dirham.js";
import { standardGoals } from "../../../shared/monthly.js";
import { albumKey } from "../../../shared/album.js";
import { results } from "../monthly/results.js";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { firstYear } from "../../../shared/workspace.js";
import { readPlan } from "../monthly/store.js";
import { byDay, isGoal, type Book } from "../../../shared/annual/model.js";
import { balance, payslips, sum } from "../../../shared/annual/money.js";
import { report } from "../../../shared/annual/reports.js";
import { progress } from "../../../shared/annual/progress.js";
import { nextSession } from "../../../shared/annual/dashboard.js";
import { shift, status, periods } from "../../../shared/discipline.js";
import {
  categories,
  type Category,
  type Preferences,
} from "../../../shared/notifications.js";
import { journal } from "../annual/store.js";
import { loadHabits } from "../discipline/store.js";
import { windowAt } from "./clock.js";
import { hash } from "./push.js";
import { rows, type Connection } from "./db.js";

export type Candidate = { key: string; category: Category; detail: string };
const notice = (category: Category, id: string, detail: string): Candidate => ({
  key: hash(category + ":" + id),
  category,
  detail,
});
type Deadline = "debt" | "goal" | "salary" | "protein";
export function deadlines(
  book: Book,
  day: string,
  types: Set<Category>,
  prefs: Preferences,
  previous?: Book,
) {
  const list: Candidate[] = [];
  const { entries, today, year } = book;
  const totals = balance(entries);
  function add(
    kind: Deadline,
    id: string,
    due: string | undefined,
    label: string,
  ) {
    if (!types.has(kind) || !due || due < today) return;
    const advance = shift(day, prefs[kind].days) === due;
    if (day !== due && !advance) return;
    list.push(
      notice(
        kind,
        id + ":" + due + (advance ? ":before" : ":due"),
        label + " · " + due,
      ),
    );
  }
  if (types.has("debt"))
    for (const e of entries) {
      if ((e.kind === "legacy" || e.kind === "loan") && totals.loans.get(e.id))
        add("debt", e.id, e.deadline, e.name!);
    }
  if (types.has("salary"))
    for (const slip of payslips(entries, year)) {
      if (slip.left > 0n && slip.month.startsWith(year + "-"))
        add(
          "salary",
          slip.staff.id + ":" + slip.month,
          slip.due,
          slip.staff.name + " · " + slip.month,
        );
    }
  if (types.has("goal"))
    for (const g of entries.filter(isGoal)) {
      if (g.deadline && !progress(g, book, totals).done)
        add("goal", g.id, g.deadline, g.name);
    }
  if (types.has("protein")) {
    const last = [...(previous?.entries ?? []), ...entries]
      .filter((e) => e.kind === "treatment" && e.day! <= today)
      .sort(byDay)
      .at(-1);
    if (last)
      add("protein", last.id, nextSession(last.day!), "جلسة البروتين المقبلة");
  }
  return list;
}

export async function candidates(
  db: MySql2Database,
  c: Connection,
  now: Date,
  p: Preferences,
) {
  const w = windowAt(now, p.quiet);
  const list: Candidate[] = [];
  if (!p.enabled || w.silent) return list;
  const year = Number(w.today.slice(0, 4));

  const years = new Set(
    (
      await rows(
        c,
        "SELECT year_number FROM workspace_years WHERE year_number BETWEEN ? AND ?",
        [year - 1, year],
      )
    ).map((r) => Number(r.year_number)),
  );
  const books = new Map<number, Book>();
  async function read(y: number) {
    let b = books.get(y);
    if (!b) {
      const { state } = await journal(c, y, false);
      b = {
        year: y,
        today: w.today,
        entries: state.entries.filter(
          (e) => e.carriedFrom || !state.removed.has(e.id),
        ),
        initialized: state.initialized,
        revision: state.revision,
      };
      books.set(y, b);
    }
    return b;
  }
  const yesterday = shift(w.today, -1);
  if (p.personal.enabled) {
    const reminders = await rows(
      c,
      "SELECT reminder_id,revision,local_at,title,note FROM personal_reminders WHERE active=1 AND local_at BETWEEN ? AND ? ORDER BY local_at",
      [yesterday + "T00:00", w.end],
    );
    for (const r of reminders)
      if (w.due(r.local_at)) {
        list.push(
          notice(
            "personal",
            r.reminder_id + ":" + r.revision,
            [r.title, r.note].filter(Boolean).join(" · "),
          ),
        );
      }
  }
  if (p.goal.enabled && year >= firstYear) {
    for (const m of new Set([yesterday.slice(0, 7), w.today.slice(0, 7)])) {
      if (+m.slice(0, 4) < firstYear) continue;
      const { plan } = await readPlan(c, m);
      const pending = plan.goals.filter((g) => g.reminder && w.due(g.reminder));
      if (!pending.length) continue;
      const b = await read(+m.slice(0, 4));
      const scores = results(
        m,
        w.today,
        plan,
        b.entries,
        await loadHabits(db, b.year),
      );
      for (const g of pending)
        if (!scores.series[g.id]!.done)
          list.push(
            notice(
              "goal",
              "monthly:" + m + ":" + g.id + ":" + g.reminder,
              "خطة " + m + " · " + g.title,
            ),
          );
    }
  }
  for (const d of [yesterday, w.today]) {
    const y = Number(d.slice(0, 4));
    const due = new Set(
      categories.filter(
        (k) => k !== "personal" && p[k].enabled && w.due(d + "T" + p[k].time),
      ),
    );
    if (!due.size || y < firstYear) continue;
    const prior = shift(d, -1),
      py = Number(prior.slice(0, 4));
    if (due.has("summary") && d.endsWith("-01") && years.has(py)) {
      const b = await read(py);
      const month = prior.slice(0, 7);
      const flow = report(balance(b.entries).ledger, month, 0n, w.today);
      const adherence = periods(await loadHabits(db, py), prior, w.today).month;
      if (adherence.total || flow.incoming || flow.outgoing) {
        const detail = [
          month,
          "الدخل المكتسب " + money(sum(flow.earned)),
          "المصاريف " + money(sum(flow.expenses)),
        ];
        if (adherence.total) detail.push("الانضباط " + adherence.percent + "%");
        list.push(notice("summary", month, detail.join(" · ")));
      }
    }
    const month = d.slice(0, 7);
    if (
      due.has("planning") &&
      d.endsWith("-01") &&
      !standardGoals(month, (await readPlan(c, month)).plan).goals.length
    )
      list.push(notice("planning", month, "حدّد أهداف شهر " + month));
    if (
      due.has("review") &&
      shift(d, 1).endsWith("-01") &&
      !(await readPlan(c, month)).plan.review?.complete
    )
      list.push(notice("review", month, "أكمل مراجعة شهر " + month));
    if (!years.has(y)) continue;
    if (due.has("habits")) {
      const missing = (await loadHabits(db, y)).filter((h) =>
        ["pending", "missed"].includes(status(h, d, w.today)),
      );
      if (missing.length)
        list.push(
          notice(
            "habits",
            d,
            "عادات بانتظار التسجيل · " + d + " · " + missing.length,
          ),
        );
    }
    if (due.has("moments") && shift(d, 1).endsWith("-01")) {
      // Only the existence of a memory leaves SQL. Never fetch a caption, story or file.
      const monthNumber = Number(d.slice(5, 7));
      const [documented] = await rows(
        c,
        `SELECT 1 FROM vault_records
        WHERE section_name='moments' AND record_key=? AND
          (JSON_UNQUOTE(JSON_EXTRACT(payload,'$.story')) REGEXP '[^[:space:]]'
           OR JSON_LENGTH(payload,'$.photos')>0)
        UNION ALL
        SELECT 1 FROM vault_records r
        WHERE section_name='album' AND record_key=? AND EXISTS (
          SELECT 1 FROM JSON_TABLE(r.payload,'$.photos[*]'
            COLUMNS (trashed INT PATH '$.trash')) AS p WHERE COALESCE(p.trashed,0)=0
        ) LIMIT 1`,
        [
          "story-" + y + "-" + monthNumber,
          albumKey({ year: y, month: monthNumber }),
        ],
      );
      if (!documented)
        list.push(notice("moments", d, "دوّن ذكريات شهر " + d.slice(0, 7)));
    }
    if (
      ["salary", "debt", "goal", "protein"].some((k) => due.has(k as Category))
    ) {
      const previous =
        due.has("protein") && years.has(y - 1) ? await read(y - 1) : undefined;
      list.push(...deadlines(await read(y), d, due, p, previous));
      // Project January through the existing journal, even before the year is
      // opened. Each book handles its own months only, never carried arrears.
      if (due.has("salary") && !shift(d, p.salary.days).startsWith(y + "-"))
        list.push(...deadlines(await read(y + 1), d, new Set(["salary"]), p));
    }
  }
  return list;
}
