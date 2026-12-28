import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  Plus,
  X,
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

type Score = ReturnType<typeof progress>;
function Art({ goal: g }: { goal: Goal }) {
  if (g.photo || g.art === "car")
    return (
      <img
        className="a-art"
        src={g.photo ? photoUrl(g.photo) : "/motor.webp"}
        alt={g.name}
      />
    );
  if (g.art === "phone")
    return (
      <svg className="a-phone" viewBox="0 0 54 74" aria-label="هاتف" role="img">
        <g transform="rotate(-12 27 37)">
          <rect
            x="8"
            y="4"
            width="37"
            height="66"
            rx="7"
            stroke="#e0ceac"
            fill="#756b59"
          />
          <rect x="10" y="5" width="34" height="64" rx="6" fill="#3b3934" />
          <rect x="12" y="8" width="21" height="22" fill="#625d55" rx="5" />
          {[
            [18, 14],
            [18, 24],
            [27, 19],
          ].map(([x, y]) => (
            <circle
              key={y}
              cx={x}
              cy={y}
              r="4"
              stroke="#ad9e82"
              fill="#101316"
            />
          ))}
        </g>
      </svg>
    );
  return null;
}
export function Featured({
  goal: g,
  score: p,
  open,
}: {
  goal: Goal;
  score: Score;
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
        <Bar percent={p.percent} />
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
  open,
  save,
  show,
  busy,
}: {
  book: Book;
  open: (g: Goal) => void;
  save: Save;
  show: Show;
  busy: boolean;
}) {
  const [order, setOrder] = useState(false);
  const [issue, setIssue] = useState("");
  const totals = balance(book.entries);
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
        <Featured goal={main.g} score={main.p} open={() => open(main.g)} />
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
                  {label}
                  <small>{String(group.length).padStart(2, "0")}</small>
                </h2>
                {group.map(({ g, p }, i) => {
                  const fmt = p.unit === "money" ? mad : number;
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
                            <bdi>{fmt(p.value)}</bdi>
                            <Bar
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

function Drawer({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="annual a-drawer"
      aria-labelledby="drawer-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="a-top">
        <h2 id="drawer-title">{title}</h2>
        <button aria-label="إغلاق" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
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
      {e.photo && <img src={photoUrl(e.photo)} alt={e.name ?? "صورة خاصة"} />}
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
          e.next && "المقبل " + e.next,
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
}: {
  year: number;
  refresh: () => Promise<void>;
  finance: boolean;
}) {
  const api = useBook(year, refresh);
  const [goalId, setGoalId] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [view, setView] = useState<Entry>();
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
  if (!book) return <div className="annual">{notice}</div>;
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
    show,
    inspect: (e) => {
      api.clear();
      setView(e);
    },
  };
  const modal = !!(draft || goal || view || history);
  const negative = balance(book.entries).free < 0n;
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
      {warning}
      {finance ? (
        <Finance context={context} save={save} busy={api.busy || api.stale} />
      ) : (
        <Board
          book={book}
          open={(g) => {
            api.clear();
            setGoalId(g.id);
          }}
          save={save}
          busy={api.busy}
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
              <div className="a-tools">
                <button onClick={() => show(view.kind, view)}>
                  تعديل أو حذف
                </button>
                <button onClick={() => setHistory(view)}>سجل التعديلات</button>
              </div>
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
