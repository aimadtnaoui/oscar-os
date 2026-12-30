import { annualPace } from "../../../shared/monthly";
import { GoalImage } from "./GoalImage";
import { useHold } from "../history/controls";
import { useTarget } from "../search/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  Plus,
  ArrowRight,
  ArrowUpLeft,
  SlidersHorizontal,
} from "lucide-react";
import {
  actions,
  areas,
  entry,
  isGoal,
  kinds,
  modes,
  type Book,
  type Entry,
  type Goal,
  type Prior,
} from "../../../shared/annual/model";
import { balance } from "../../../shared/annual/money";
import { nextSession } from "../../../shared/annual/dashboard";
import { progress } from "../../../shared/annual/progress";
import { request } from "../access";
import { useBook } from "./useBook";
import {
  mad,
  number,
  photoUrl,
  title,
  units,
  type Context,
  type Save,
  type Show,
} from "./common";
import { EntryForm, type Draft } from "./Form";
import { Bar, Details } from "./Details";
import { Finance } from "./Finance";
import "./annual.css";
import "./finance.css";
import { Art, Drawer } from "./Elements";
import { Dashboard } from "./Dashboard";
import type { Settings } from "../../../shared/workspace";

type Score = ReturnType<typeof progress>;
const countLabels: Partial<Record<Goal["mode"], string>> = {
  members: "عضوية",
  collection: "قطعة",
  team: "موظف",
  platforms: "منصة",
  steps: "مهمة",
};
function showScore(g: Goal, p: Score) {
  if (p.unit === "money") return mad(p.value);
  const value = number(p.value);
  const label = countLabels[g.mode];
  return label ? value + " " + label : value;
}
export function Featured({
  goal: g,
  score: p,
  pace,
  open,
}: {
  goal: Goal;
  score: Score;
  pace: number;
  open: () => void;
}) {
  const fmt = p.unit === "money" ? mad : number;
  return (
    <button className="a-feature" onClick={open}>
      <Art goal={g} />
      <div className="a-front">
        <small>
          الهدف الرئيسي <ArrowUpLeft size={15} />
        </small>
        <h2>{g.name}</h2>
        <div className="a-feature-line">
          {p.unit !== "text" && (
            <strong>
              <bdi>{fmt(p.value)}</bdi>
              {p.target > 0n && (
                <>
                  {" "}
                  من <bdi>{fmt(p.target)}</bdi>
                </>
              )}
            </strong>
          )}
          <span>{p.label}</span>
        </div>
        {p.done && g.mode === "purchase" && p.percent !== null && (
          <span>نسبة الثمن من الميزانية</span>
        )}
        <Bar pace={pace} percent={p.percent} />
        {p.target > 0n && !p.done && (
          <span>
            المتبقي <bdi>{fmt(p.remaining)}</bdi>
          </span>
        )}
      </div>
    </button>
  );
}
function Board({
  book,
  totals,
  open,
  save,
  show,
  busy,
}: {
  book: Book;
  totals: Context["totals"];
  open: (g: Goal) => void;
  save: Save;
  show: Show;
  busy: boolean;
}) {
  const [order, setOrder] = useState(false);
  const [folded, fold] = useState<string[]>([]);
  const [issue, setIssue] = useState("");
  const goals = book.entries
    .filter(isGoal)
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  const list = goals.map((g) => ({ g, p: progress(g, book, totals) }));
  const completed = list.filter((a) => a.p.done).length;
  const blocked = list.filter((a) => a.p.blocked).length;
  const main = list.find((a) => a.g.area === "main");
  async function importGoals(file: File) {
    try {
      if (file.size > 120000) throw new Error();
      const config = JSON.parse(await file.text());
      if (config.year !== book.year) throw new Error();
      const initial = entry.array().parse(config.goals);
      await save({ initial });
    } catch {
      setIssue("اختر ملف أهداف صالحًا للسنة المحددة.");
    }
  }
  function move(a: Goal, b: Goal) {
    const ids = goals.map((g) => g.id);
    const i = ids.indexOf(a.id),
      j = ids.indexOf(b.id);
    ids[i] = b.id;
    ids[j] = a.id;
    void save({ order: ids });
  }
  return (
    <>
      <div className="a-head">
        <div className="a-count">
          <strong>{list.length}</strong> هدفًا <i /> <b>{completed}</b> مكتملة{" "}
          <i /> <b>{list.length - completed - blocked}</b> قيد الإنجاز{" "}
          {blocked > 0 && (
            <>
              {" "}
              <i /> <b>{blocked}</b> متعثرة
            </>
          )}
        </div>
        <div className="a-tools">
          {!!list.length && (
            <button
              aria-label="ترتيب الأهداف"
              aria-pressed={order}
              onClick={() => setOrder(!order)}
            >
              <SlidersHorizontal size={17} />
              {order ? "تم" : ""}
            </button>
          )}
          <button className="a-gold" onClick={() => show("goal")}>
            <Plus size={17} />
            إضافة هدف
          </button>
        </div>
      </div>
      {!list.length && (
        <div className="a-empty">
          <h2>أهداف {book.year}</h2>
          {!book.initialized && (
            <label>
              استيراد ملف الأهداف الخاص
              <input
                type="file"
                accept=".json"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importGoals(file);
                  e.target.value = "";
                }}
              />
            </label>
          )}
          {issue && <p role="alert">{issue}</p>}
        </div>
      )}
      {main && (
        <Featured
          pace={annualPace(main.g, book)}
          goal={main.g}
          score={main.p}
          open={() => open(main.g)}
        />
      )}
      <div className="a-groups">
        {Object.entries(areas)
          .filter(([area]) => area !== "main")
          .map(([area, label]) => {
            const group = list.filter((a) => a.g.area === area);
            if (!group.length) return null;
            return (
              <section key={area}>
                <h2>
                  <button
                    className="goal-fold"
                    aria-expanded={!folded.includes(area)}
                    onClick={() =>
                      fold((all) =>
                        all.includes(area)
                          ? all.filter((a) => a !== area)
                          : [...all, area],
                      )
                    }
                  >
                    {label}
                    <small>{String(group.length).padStart(2, "0")}</small>
                    <ChevronUp size={16} />
                  </button>
                </h2>
                {!folded.includes(area) &&
                  group.map(({ g, p }, i) => {
                    return (
                      <div key={g.id} className="a-row">
                        <button className="a-card" onClick={() => open(g)}>
                          <span className="a-index">
                            {g.photo || g.art ? (
                              <Art goal={g} />
                            ) : (
                              String(i + 1).padStart(2, "0")
                            )}
                          </span>
                          <span className="a-title">
                            <strong>{g.name}</strong>
                            <small>
                              {p.done
                                ? "مكتمل"
                                : p.blocked
                                  ? "متعثر"
                                  : p.label || modes[g.mode]}
                              {g.priority === "high"
                                ? " · أولوية عالية"
                                : g.priority === "low"
                                  ? " · أولوية منخفضة"
                                  : ""}
                            </small>
                          </span>
                          {p.unit !== "text" && (
                            <span className="a-mini">
                              <bdi>{showScore(g, p)}</bdi>
                              <Bar
                                pace={annualPace(g, book)}
                                percent={
                                  p.done && g.mode === "purchase"
                                    ? null
                                    : p.percent
                                }
                              />
                            </span>
                          )}
                          {!order && <ChevronLeft size={16} />}
                        </button>
                        {order && (
                          <div>
                            <button
                              disabled={busy || i === 0}
                              aria-label="رفع"
                              onClick={() => move(g, group[i - 1]!.g)}
                            >
                              <ChevronUp size={19} />
                            </button>
                            <button
                              disabled={busy || i === group.length - 1}
                              aria-label="خفض"
                              onClick={() => move(g, group[i + 1]!.g)}
                            >
                              <ChevronDown size={19} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </section>
            );
          })}
      </div>
    </>
  );
}

function RecordDetail({
  record: e,
  context,
}: {
  record: Entry;
  context: Context;
}) {
  const ref = context.book.entries.find((r) => r.id === e.ref);
  const parent = context.book.entries.find((r) => r.id === e.goal);
  return (
    <div className="a-version">
      {e.photo && (
        <GoalImage src={photoUrl(e.photo)} alt={e.name ?? "صورة خاصة"} />
      )}
      <strong>{title(e, context.book.entries)}</strong>
      <p>
        {[
          parent?.name,
          ref?.name,
          e.mode && modes[e.mode],
          e.model,
          e.role,
          e.contact,
          e.category,
          e.note,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p>
        {[
          e.day,
          e.time,
          e.end && "حتى " + e.end,
          e.month,
          e.deadline &&
            (e.kind === "goal" ? "الموعد النهائي " : "الاستحقاق ") + e.deadline,
          e.kind === "treatment" && e.day
            ? "المقبل " + nextSession(e.day)
            : e.next && "المقبل " + e.next,
          e.due && "الاستحقاق يوم " + e.due,
          e.priority &&
            { high: "عالية", normal: "عادية", low: "منخفضة" }[e.priority],
          e.done !== undefined && (e.done ? "مكتملة" : "مفتوحة"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p>
        {[
          e.amount !== undefined && mad(e.amount),
          e.expected && "المتوقع " + mad(e.expected),
          e.count !== undefined && number(e.count),
          e.baseline && units(e.baseline),
          e.value && units(e.value),
        ]
          .filter((x) => typeof x === "string")
          .join(" · ")}
      </p>
      {e.url && (
        <a href={e.url} rel="noreferrer" target="_blank">
          فتح الرابط
        </a>
      )}
    </div>
  );
}
function Versions({ record, context }: { record: Entry; context: Context }) {
  const [list, setList] = useState<Prior[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void request("annual", { year: context.book.year, history: record.id })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (live) setList(data.reverse());
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [context.book.year, record.id]);
  if (!list)
    return <p>{failed ? "تعذر تحميل التعديلات." : "جارٍ تحميل السجل…"}</p>;
  return (
    <>
      {list.map(({ entry, removed, at }, i) => (
        <div key={i}>
          <small>
            {removed ? "حذف · " : ""}
            {new Date(at.replace(" ", "T") + "Z").toLocaleString("ar-MA", {
              timeZone: "Africa/Casablanca",
            })}
          </small>
          <RecordDetail record={entry} context={context} />
        </div>
      ))}
    </>
  );
}

export function Annual({
  year,
  refresh,
  finance,
  dashboard,
}: {
  year: number;
  refresh: () => Promise<void>;
  finance?: boolean;
  dashboard?: Settings;
}) {
  const api = useBook(year, refresh);
  const target = useTarget();
  const selected = target?.year === year ? target.id : undefined;
  const [goalId, setGoalId] = useState<string | undefined>(selected);
  const [draft, setDraft] = useState<Draft>();
  useHold(!!draft);
  const [viewId, setView] = useState<string | undefined>(selected);
  const view = api.book?.entries.find((e) => e.id === viewId && !isGoal(e));
  const [history, setHistory] = useState<Entry>();
  const { book } = api;
  function close() {
    setDraft(undefined);
    setView(undefined);
    setHistory(undefined);
    setGoalId(undefined);
    api.clear();
  }
  const save: Save = async (cmd) => {
    if (api.stale) return false;
    if (!(await api.save(cmd))) return false;
    if ("remove" in cmd && cmd.remove === goalId) setGoalId(undefined);
    setDraft(undefined);
    setView(undefined);
    return true;
  };
  const notice = (
    <div className="a-notice" role="status">
      {api.error && <span role="alert">{api.error}</span>}
      {api.stale ? (
        <button
          onClick={() => {
            close();
            void api.reload();
          }}
        >
          تحديث السجل قبل المتابعة
        </button>
      ) : api.busy ? (
        "جارٍ الاتصال…"
      ) : api.saved ? (
        "تم الحفظ"
      ) : (
        ""
      )}
    </div>
  );
  const totals = useMemo(() => book && balance(book.entries), [book]);
  if (!book || !totals) return <div className="annual">{notice}</div>;
  const goal = book.entries.filter(isGoal).find((g) => g.id === goalId);
  const show: Show = (kind, existing, g, defaults) => {
    api.clear();
    const parent =
      g ?? book.entries.filter(isGoal).find((e) => e.id === existing?.goal);
    const record = existing ?? {
      kind,
      id: crypto.randomUUID(),
      ...(parent && actions[parent.mode].includes(kind)
        ? { goal: parent.id }
        : {}),
      ...defaults,
    };
    setDraft({
      record,
      ...(existing ? { original: existing } : {}),
      ...(parent ? { goal: parent } : {}),
    });
  };
  const context: Context = {
    book,
    totals,
    show,
    inspect: (e) => {
      api.clear();
      setView(e.id);
    },
  };
  const modal = !!(draft || goal || view || history);
  const negative = totals.free < 0n;
  const warning = negative && (
    <p className="a-danger">
      الرصيد الحر سالب. التخصيصات الجديدة متوقفة حتى يتوفر رصيد كافٍ.
    </p>
  );
  function back() {
    api.clear();
    if (history) setHistory(undefined);
    else if (draft) setDraft(undefined);
    else if (view) setView(undefined);
    else close();
  }
  const name = history
    ? "سجل التعديلات"
    : draft
      ? draft.record.kind === "earned" && !draft.original && !draft.goal
        ? "تسجيل دخل"
        : (draft.original ? "تعديل " : "إضافة ") + kinds[draft.record.kind]
      : view
        ? kinds[view.kind]
        : (goal?.name ?? "");
  return (
    <div className="annual">
      {!modal && notice}
      {!dashboard && warning}
      {dashboard ? (
        <Dashboard
          context={context}
          settings={dashboard}
          refresh={refresh}
          open={(g) => {
            api.clear();
            setGoalId(g.id);
          }}
          save={save}
          busy={api.busy || api.stale}
        />
      ) : finance ? (
        <Finance context={context} save={save} busy={api.busy || api.stale} />
      ) : (
        <Board
          book={book}
          totals={totals}
          open={(g) => {
            api.clear();
            setGoalId(g.id);
          }}
          save={save}
          busy={api.busy || api.stale}
          show={show}
        />
      )}
      {modal && (
        <Drawer key={name} title={name} close={close}>
          {notice}
          {warning}
          {(history || draft || view) && (
            <button className="a-link" onClick={back}>
              <ArrowRight size={17} />
              رجوع
            </button>
          )}
          {history ? (
            <Versions record={history} context={context} />
          ) : draft ? (
            <EntryForm
              book={book}
              draft={draft}
              refresh={refresh}
              busy={api.busy || api.stale}
              save={save}
            />
          ) : view ? (
            <>
              <RecordDetail record={view} context={context} />
              {view.carriedFrom ? (
                <p>
                  {view.kind === "opening"
                    ? "يُحسب تلقائيًا من رصيد نهاية سنة "
                    : "لتصحيح الأصل، اختر سنة "}
                  {view.carriedFrom}
                </p>
              ) : (
                <div className="a-tools">
                  <button onClick={() => show(view.kind, view)}>
                    تعديل أو حذف
                  </button>
                  <button onClick={() => setHistory(view)}>
                    سجل التعديلات
                  </button>
                </div>
              )}
            </>
          ) : (
            goal && (
              <Details
                goal={goal}
                context={context}
                refresh={refresh}
                history={setHistory}
              />
            )
          )}
        </Drawer>
      )}
    </div>
  );
}
