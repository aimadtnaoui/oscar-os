import { GoalForecast } from "./Forecast";
import { Levels } from "../monthly/Levels";
import { achievements, linked } from "../../../shared/annual/milestones";
import { AnnualChart } from "./AnnualChart";
import { annualPace } from "../../../shared/monthly";
import { GoalImage } from "./GoalImage";
import { nextSession } from "../../../shared/annual/dashboard";
import { useState } from "react";
import { Pencil, Plus, History } from "lucide-react";
import {
  actions,
  amount,
  byDay,
  goalEntries,
  kinds,
  type Goal,
  type Entry,
  type Kind,
} from "../../../shared/annual/model";
import { balance, outflows, payslips, sum } from "../../../shared/annual/money";
import {
  elapsed,
  last,
  metricRate,
  progress,
} from "../../../shared/annual/progress";
import { anchor, periods, versionAt } from "../../../shared/discipline";
import { useJournal } from "../discipline/useJournal";
import { request } from "../access";
import { mad, photoUrl, units, number, type Context } from "./common";
import { Rows, Breakdown } from "./Rows";

export function Bar({
  percent,
  pace,
}: {
  percent: number | null;
  pace?: number | undefined;
}) {
  if (percent === null) return null;
  return (
    <div className="a-bar">
      {pace === undefined ? (
        <progress aria-label="التقدم" value={percent} max={100} />
      ) : (
        <span className="a-pace">
          <progress aria-label="التقدم" value={percent} max={100} />
          <i aria-hidden="true" style={{ right: pace + "%" }} />
        </span>
      )}
      <bdi>{percent}%</bdi>
    </div>
  );
}
function Summary({
  goal: g,
  book,
  score: p,
}: {
  goal: Goal;
  book: Context["book"];
  score: ReturnType<typeof progress>;
}) {
  const fmt = p.unit === "money" ? mad : number;
  return (
    <div className="a-summary">
      {p.label && <span>{p.label}</span>}
      {p.unit !== "text" && (
        <div className="a-numbers">
          <div>
            <small>
              {g.mode === "purchase"
                ? p.done
                  ? "ثمن الشراء"
                  : "المخصّص"
                : g.mode === "income"
                  ? "الرصيد النقدي"
                  : "المحقّق"}
            </small>
            <bdi>{fmt(p.value)}</bdi>
          </div>
          {!!p.target && (
            <>
              <div>
                <small>المستهدف</small>
                <bdi>{fmt(p.target)}</bdi>
              </div>
              <div>
                <small>المتبقي</small>
                <bdi>{fmt(p.done ? 0n : p.remaining)}</bdi>
              </div>
            </>
          )}
        </div>
      )}
      {g.mode === "purchase" && p.done && p.percent !== null && (
        <p>نسبة الثمن من الميزانية</p>
      )}
      <Bar pace={annualPace(g, book)} percent={p.percent} />
    </div>
  );
}

type Props = { goal: Goal; context: Context; rows: Entry[] };
export function Payroll({
  rows,
  goal,
  context: {
    book: { year, today },
    show,
    inspect,
  },
}: Omit<Props, "goal"> & { goal?: Goal }) {
  const slips = payslips(rows, year);
  const closed = today > year + "-12-31";
  const [month, setMonth] = useState("");
  const payments = rows.filter((e) =>
    ["salary", "advance", "bonus"].includes(e.kind),
  );
  const subsetMonths = payments.map((e) => e.day!.slice(0, 7));
  const subset = payments.filter((e) => e.day!.startsWith(month));
  const due = slips.filter((s) => s.month.startsWith(month));
  return (
    <>
      <label>
        إحصائيات الرواتب حسب الشهر
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">السنة كاملة</option>
          {[...new Set([...slips.map((s) => s.month), ...subsetMonths])]
            .sort()
            .map((m) => (
              <option key={m}>{m}</option>
            ))}
        </select>
      </label>
      <p>
        المدفوع حسب تاريخ الدفع {mad(sum(subset))} · المتبقي عن أشهر العمل{" "}
        {mad(due.reduce((n, s) => n + s.left, 0n))}
      </p>
      <Breakdown rows={subset} />
      {rows
        .filter((e) => e.kind === "staff")
        .map((staff) => (
          <details key={staff.id}>
            <summary>
              {staff.name} · {staff.role} ·{" "}
              {staff.day! > today
                ? "لم يبدأ"
                : staff.end && staff.end < (closed ? year + "-12-31" : today)
                  ? "انتهى العمل"
                  : closed
                    ? "كان يعمل بنهاية السنة"
                    : "يعمل حاليًا"}
            </summary>
            <button className="a-link" onClick={() => inspect(staff)}>
              بيانات الموظف
            </button>
            {staff.carriedFrom && (
              <div className="a-tools">
                {(["wage", "advance", "bonus"] as const).map((k) => (
                  <button
                    className="a-link"
                    key={k}
                    onClick={() =>
                      show(k, undefined, undefined, { ref: staff.id })
                    }
                  >
                    {kinds[k]}
                  </button>
                ))}
                {rows
                  .filter((e) => e.kind === "wage" && e.ref === staff.id)
                  .map((e) => (
                    <button
                      className="a-link"
                      key={e.id}
                      onClick={() => inspect(e)}
                    >
                      {e.day} · {mad(e.amount!)}
                    </button>
                  ))}
              </div>
            )}
            {due
              .filter((s) => s.staff.id === staff.id)
              .map((s) => (
                <div className="a-slip" key={s.month}>
                  <strong>
                    {s.due} ·{" "}
                    {!s.left
                      ? "مدفوع"
                      : s.due < today
                        ? "متأخر"
                        : s.due === today
                          ? "مستحق"
                          : "مقبل"}
                  </strong>
                  <p>
                    الأجر {mad(s.total)} · المدفوع {mad(s.paid)} (منه تسبيق{" "}
                    {mad(s.advance)})
                  </p>
                  {!!s.left && (
                    <button
                      className="a-link"
                      onClick={() =>
                        show("salary", undefined, goal, {
                          ref: staff.id,
                          month: s.month,
                          amount: String(s.left),
                        })
                      }
                    >
                      دفع المتبقي {mad(s.left)}
                    </button>
                  )}
                </div>
              ))}
          </details>
        ))}
    </>
  );
}
function RoutineStats({
  rows,
  context,
  refresh,
}: Props & { refresh: () => Promise<void> }) {
  const log = useJournal(context.book.year, refresh);
  const journal = log.data;
  if (!journal) return <p>{log.error || "جارٍ تحميل الالتزام…"}</p>;
  return (
    <>
      {rows
        .filter((e) => e.kind === "routine")
        .map((e) => {
          const h = journal.habits.find((a) => a.id === e.habit);
          if (!h) return null;
          const day = anchor(journal.year, journal.today);
          const p = periods([h], day, journal.today).year;
          return (
            <div key={e.id}>
              <button className="a-link" onClick={() => context.inspect(e)}>
                {e.category} · {versionAt(h, day).name} · {p.done} من {p.total}
              </button>
              <Bar percent={p.percent} />
            </div>
          );
        })}
      <a href="#discipline">تسجيل الإنجاز في الانضباط اليومي</a>
    </>
  );
}

export function Trend({ values, days }: { values: bigint[]; days?: string[] }) {
  if (values.length < 2) return null;
  const max = values.reduce((a, b) => (a > b ? a : b)),
    min = values.reduce((a, b) => (a < b ? a : b));
  const points = values.map((v, i) => [
    4 +
      292 *
        (days
          ? elapsed(days[0]!, days[i]!) /
            Math.max(1, elapsed(days[0]!, days.at(-1)!))
          : i / (values.length - 1)),
    max === min ? 35 : 64 - Number(((v - min) * 580n) / (max - min)) / 10,
  ]);
  return (
    <svg
      className="a-trend"
      viewBox="0 0 300 70"
      role="img"
      aria-label="التغيّر مع الزمن من اليسار إلى اليمين"
    >
      <path d="M0 64H300M0 35H300M0 6H300" stroke="#ffffff12" />
      <polyline
        points={points.join(" ")}
        stroke="currentColor"
        strokeWidth="1.6"
        fill="none"
      />
      {points.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="2.5" fill="currentColor" />
      ))}
    </svg>
  );
}
function Growth({ rows, goal, context: { show, inspect } }: Props) {
  const group = goal.mode === "members";
  return (
    <>
      {group ? (
        <p>
          المجموع يشمل العضويات المتكررة بين المجموعات. أدخل آخر عدد لكل مجموعة.
        </p>
      ) : (
        <p>كل مؤشر مستقل. الوزن وحده لا يقيس الصحة أو المظهر.</p>
      )}
      {rows
        .filter((e) => e.kind === (group ? "group" : "metric"))
        .map((e) => {
          const kind = group ? "reading" : "measure";
          const latest = last(rows, e.id, kind);
          const vals = rows
            .filter((r) => r.ref === e.id && r.kind === kind)
            .sort(byDay)
            .map((r) => BigInt(r.count ?? r.value!));
          const change =
            vals.length >= 2 ? vals.at(-1)! - vals.at(-2)! : undefined;
          return (
            <div className="a-measure" key={e.id}>
              <button className="a-line" onClick={() => inspect(e)}>
                {e.photo && <GoalImage src={photoUrl(e.photo)} alt="" />}
                {e.name}
                <bdi>
                  {group
                    ? latest
                      ? number(latest.count!)
                      : "—"
                    : units(latest?.value ?? e.baseline!)}
                </bdi>
              </button>
              {group ? (
                change !== undefined && (
                  <small>
                    التغيّر{" "}
                    <bdi>
                      {change > 0n ? "+" : ""}
                      {number(change)}
                    </bdi>
                  </small>
                )
              ) : (
                <>
                  <p>
                    البداية {units(e.baseline!)} · المستهدف {units(e.value!)}
                  </p>
                  <Bar percent={metricRate(e, latest)} />
                </>
              )}
              <Trend values={group ? vals : [BigInt(e.baseline!), ...vals]} />
              <button
                className="a-link"
                onClick={() => show(kind, undefined, goal, { ref: e.id })}
              >
                {kinds[kind]}
              </button>
            </div>
          );
        })}
    </>
  );
}
function SetupArchive({ context }: { context: Context }) {
  const [past, setPast] = useState<{ year: number; items: Entry[] }[]>();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        className="a-link"
        onClick={async () => {
          try {
            const r = await request("annual", {
              year: context.book.year,
              previous: true,
            });
            if (!r.ok) throw new Error();
            setPast(await r.json());
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        تطور التجهيزات في السنوات السابقة
      </button>
      {failed && <p>تعذر تحميل السجل السابق.</p>}
      {past?.length === 0 && <p>لا سجلات سابقة.</p>}
      {past?.map((a) => (
        <div key={a.year}>
          <h3>{a.year}</h3>
          {a.items.map((e) => (
            <p key={e.id}>
              {e.photo && <GoalImage src={photoUrl(e.photo)} alt="" />}
              {e.day} · {kinds[e.kind]} · {e.name ?? e.category}{" "}
              {e.amount && mad(e.amount)}
            </p>
          ))}
        </div>
      ))}
    </>
  );
}
function Debts({ rows, goal, context }: Props) {
  const debts = rows.filter((e) => e.kind === "legacy" || e.kind === "loan");
  const ledger = balance(rows);
  return (
    <>
      {goal.expected && (
        <p>
          الديون السابقة المدخلة{" "}
          {mad(sum(debts.filter((e) => e.kind === "legacy")))} من{" "}
          {mad(goal.expected)}. المرجع للمطابقة فقط ولا يُضاف إلى الدين.
        </p>
      )}
      {[...new Set(debts.map((e) => e.name))].map((name) => {
        const list = debts.filter((e) => e.name === name);
        const left = list.reduce((n, e) => n + ledger.loans.get(e.id)!, 0n);
        return (
          <details key={name}>
            <summary>
              {name} · المتبقي {mad(left)}
            </summary>
            <p>
              الأصل {mad(sum(list))} · المدفوع {mad(sum(list) - left)}
            </p>
            {list.map((e) => (
              <div key={e.id}>
                <button className="a-line" onClick={() => context.inspect(e)}>
                  {kinds[e.kind]} · {e.day ?? "بلا تاريخ"} · {e.note} ·{" "}
                  {mad(e.amount!)}
                </button>
                {!!ledger.loans.get(e.id) && (
                  <button
                    className="a-link"
                    onClick={() =>
                      context.show("pay", undefined, goal, { ref: e.id })
                    }
                  >
                    سداد من {mad(ledger.loans.get(e.id)!)}
                  </button>
                )}
              </div>
            ))}
            <button
              className="a-link"
              onClick={() => context.show("loan", undefined, goal, { name })}
            >
              دين جديد للدائن
            </button>
          </details>
        );
      })}
    </>
  );
}
function Parents({ rows }: Props) {
  return (
    <>
      {["الأم", "الأب"].map((n) => {
        const list = rows.filter((e) => e.category === n);
        return (
          <details key={n}>
            <summary>
              {n} · {list.length} مساعدات · {mad(sum(list))}
            </summary>
            {[...new Set(list.map((e) => e.day!.slice(0, 7)))]
              .sort()
              .map((m) => {
                const month = list.filter((e) => e.day!.startsWith(m));
                return (
                  <p key={m}>
                    {m} · {month.length} مساعدات · {mad(sum(month))}
                  </p>
                );
              })}
          </details>
        );
      })}
    </>
  );
}

export function Details({
  goal,
  context,
  refresh,
  history,
}: {
  goal: Goal;
  context: Context;
  refresh: () => Promise<void>;
  history: (e: Entry) => void;
}) {
  const { book, show } = context;
  const rows = goalEntries(book.entries, goal).sort(byDay);
  const mode = goal.mode;
  const score = progress(goal, book, context.totals);
  const props = { rows, goal, context };
  const [kind, setKind] = useState<Kind>(actions[mode][0]!);
  const [filter, setFilter] = useState("");
  const hasStaff = rows.some((e) => e.kind === "staff");
  const choices =
    mode === "team" && !hasStaff ? (["staff"] as Kind[]) : actions[mode];
  const selected = choices.includes(kind) ? kind : choices[0]!;
  const expenses = rows.filter((e) => outflows.includes(e.kind));
  const latest = rows.filter((e) => e.kind === "treatment").at(-1);
  const photos = rows.filter((e) => e.photo);
  const waiting = rows.filter(
    (e) => e.kind === "want" && !rows.some((p) => p.ref === e.id),
  );
  const owned = rows.filter(
    (e) =>
      ["item", "owned"].includes(e.kind) &&
      !rows.some((p) => p.ref === e.id && p.kind === "sale"),
  );
  return (
    <>
      <div className="a-tools">
        <button onClick={() => show("goal", goal)}>
          <Pencil size={16} />
          تعديل الهدف
        </button>
        <button onClick={() => history(goal)}>
          <History size={16} />
          التعديلات
        </button>
      </div>
      <Summary goal={goal} book={book} score={score} />
      {goal.note && <p>{goal.note}</p>}
      {goal.model && <p>{goal.model}</p>}
      {mode === "income" && (
        <p>
          يتبع الهدف الرصيد النقدي بعد كل حركة. الدخل المكتسب خلال السنة{" "}
          {mad(context.totals.earned)}
        </p>
      )}
      {mode === "clean" && (
        <p>
          حسب الاقتراض المسجّل منذ 1 يناير. آخر اقتراض{" "}
          {rows.some((e) => !e.day) ? "غير محدّد" : (rows.at(-1)?.day ?? "—")}{" "}
          {rows.length > 0 && "· لم يتحقق الشرط السنوي"}
        </p>
      )}
      {mode === "event" && (
        <p>
          يكتمل الهدف بتأكيد المناسبة. التحضيرات المكتملة{" "}
          {rows.filter((e) => e.kind === "task" && e.done).length} من{" "}
          {rows.filter((e) => e.kind === "task").length}
        </p>
      )}
      {(mode === "collection" || mode === "event") && goal.amount && (
        <p>
          الميزانية {mad(goal.amount)} · المتاح منها{" "}
          {mad(amount(goal) - sum(expenses))}
        </p>
      )}
      {!!expenses.length && (
        <>
          <p>إجمالي المصاريف {mad(sum(expenses))}</p>
          <Breakdown rows={expenses} />
        </>
      )}
      <div className="a-tools a-add">
        <select
          aria-label="نوع التسجيل"
          value={selected}
          onChange={(e) => setKind(e.target.value as Kind)}
        >
          {choices.map((k) => (
            <option key={k} value={k}>
              {kinds[k]}
            </option>
          ))}
        </select>
        <button
          className="a-gold"
          onClick={() => show(selected, undefined, goal)}
        >
          <Plus size={17} />
          تسجيل
        </button>
      </div>
      <GoalForecast forecast={book.forecasts?.find((f) => f.id === goal.id)} />
      <AnnualChart key={goal.id} goal={goal} score={score} context={context} />
      {((mode === "income" && goal.amount === "10000000") ||
        (mode === "members" && goal.count === 100000)) &&
        linked(book.entries, mode)?.id === goal.id && (
          <Levels
            awards={achievements(
              book.entries,
              book.today,
              book.year,
              context.totals.ledger,
            )}
            kind={mode === "income" ? "net" : "growth"}
            current={
              score.unit === "text"
                ? null
                : String(score.value * (mode === "income" ? 1n : 100n))
            }
          />
        )}
      {mode === "team" && hasStaff && <Payroll {...props} />}
      {mode === "debt" && <Debts {...props} />}
      {mode === "support" && <Parents {...props} />}
      {(mode === "body" || mode === "members") && <Growth {...props} />}
      {(mode === "body" || mode === "care") && (
        <RoutineStats {...props} refresh={refresh} />
      )}
      {mode === "care" && (
        <>
          <h3>علاجات البروتين</h3>
          {latest ? (
            <p>
              آخر جلسة {latest.day} · منذ {elapsed(latest.day!, book.today)} يوم
              · المقبلة {nextSession(latest.day!)}
            </p>
          ) : (
            <p>لا جلسات بعد.</p>
          )}
          <div className="a-tools">
            {["الشعر", "البشرة", "البروتين"].map((c) => (
              <button
                key={c}
                aria-pressed={filter === c}
                onClick={() => setFilter(filter === c ? "" : c)}
              >
                {c}
              </button>
            ))}
          </div>
        </>
      )}
      {mode === "setup" && <SetupArchive context={context} />}
      {(mode === "setup" || mode === "wish") && (
        <>
          <h3>قائمة الرغبات</h3>
          {waiting
            .sort(
              (a, b) =>
                ["high", "normal", "low"].indexOf(a.priority!) -
                ["high", "normal", "low"].indexOf(b.priority!),
            )
            .map((e) => (
              <div key={e.id} className="a-tools">
                <button onClick={() => context.inspect(e)}>
                  {e.name} {e.expected && mad(e.expected)}
                </button>
                <button
                  onClick={() =>
                    show("item", undefined, goal, {
                      name: e.name!,
                      ref: e.id,
                      category: e.category!,
                      ...(e.url ? { url: e.url } : {}),
                    })
                  }
                >
                  تسجيل الشراء
                </button>
              </div>
            ))}
          <h3>المقتنيات</h3>
          {owned.map((e) => (
            <div className="a-tools" key={e.id}>
              <button onClick={() => context.inspect(e)}>{e.name}</button>
              {mode === "setup" && (
                <button
                  onClick={() =>
                    show("sale", undefined, goal, { ref: e.id, name: e.name! })
                  }
                >
                  بيع
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {mode === "platforms" &&
        rows
          .filter((e) => e.kind === "platform")
          .map((e) => (
            <button
              key={e.id}
              className="a-line"
              onClick={() => show("earned", undefined, goal, { name: e.name! })}
            >
              تسجيل دخل · {e.name}
            </button>
          ))}
      {!!photos.length && (
        <div className="a-gallery">
          {photos.map((e) => (
            <button key={e.id} onClick={() => context.inspect(e)}>
              <GoalImage
                loading="lazy"
                src={photoUrl(e.photo!)}
                alt={e.category ?? e.name}
              />
              {e.category} {e.day}
            </button>
          ))}
        </div>
      )}
      <h3>سجل الهدف</h3>
      <Rows
        rows={
          filter
            ? rows.filter(
                (e) =>
                  e.category === filter ||
                  (filter === "الشعر" &&
                    ["منتجات الشعر", "الحلاقة"].includes(e.category ?? "")) ||
                  (filter === "البروتين" && e.kind === "treatment"),
              )
            : rows
        }
        context={context}
      />
    </>
  );
}
