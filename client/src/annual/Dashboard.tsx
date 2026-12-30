import { annualPace } from "../../../shared/monthly";
import { GoalImage } from "./GoalImage";
import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeft,
  CalendarDays,
  ChevronUp,
  ChevronDown,
  Check,
  HandCoins,
  UsersRound,
  Scissors,
  Medal,
  Pin,
  PinOff,
  Wallet,
  AlarmClock,
  Target,
  CalendarClock,
  Coins,
} from "lucide-react";
import type { Settings } from "../../../shared/workspace";
import {
  actions,
  amount,
  isGoal,
  kinds,
  modes,
  rate,
  type Book,
  type Goal,
  type Kind,
} from "../../../shared/annual/model";
import { progress } from "../../../shared/annual/progress";
import {
  coverage,
  memberships,
  overview,
  pinnedGoals,
  reminders,
} from "../../../shared/annual/dashboard";
import { Discipline } from "../discipline/Discipline";
import { Dial } from "../Dial";
import { Landscape } from "../Landscape";
import { yearPosition } from "../calendar";
import {
  alertTiming,
  mad,
  number,
  photoUrl,
  type Context,
  type Save,
} from "./common";
import { Bar, Trend } from "./Details";
import { Art, Drawer } from "./Elements";
import { Ledger } from "./Finance";
import "./dashboard.css";

type Summary = ReturnType<typeof overview>;
type Props = {
  context: Context;
  open: (g: Goal) => void;
  save: Save;
  busy: boolean;
};
function SummaryPanel({
  data,
  book,
  settings,
}: {
  data: Summary;
  book: Book;
  settings: Settings;
}) {
  const { target, totals, month, percent, remaining, earned, spent } = data;
  const cashGoal = book.entries.filter(isGoal).find((g) => g.mode === "income");
  const monthName = new Date(month + "-01T12:00Z").toLocaleDateString("ar-MA", {
    month: "long",
    timeZone: "Africa/Casablanca",
  });
  const { days, elapsed } = yearPosition(
    new Date(book.today + "T12:00Z"),
    "Africa/Casablanca",
    book.year,
  );
  return (
    <section className="d-summary">
      <Landscape />
      {book.today.slice(0, 4) !== String(book.year) && (
        <p className="d-period">
          {Number(book.today.slice(0, 4)) < book.year
            ? "معاينة سنة " + book.year + " · تبدأ في 1 يناير " + book.year
            : "سجل سنة " + book.year}
        </p>
      )}
      <div className="d-cash">
        <a href="#finance">
          الرصيد النقدي <ArrowLeft size={15} />
        </a>
        <strong>
          <bdi>{mad(totals.cash)}</bdi>
        </strong>
        {target > 0n ? (
          <>
            <div className="d-amounts">
              <span>
                الهدف <bdi>{mad(target)}</bdi>
              </span>
              <span>
                المتبقي <bdi>{mad(remaining)}</bdi>
              </span>
            </div>
            <Bar
              pace={cashGoal && annualPace(cashGoal, book)}
              percent={percent}
            />
          </>
        ) : (
          <a href="#goals">تحديد هدف الرصيد السنوي</a>
        )}
      </div>
      <div className="d-time">
        <Dial settings={settings} showCity={false} />
        <div>
          <span>مسار السنة</span>
          <bdi dir="ltr">
            {elapsed} / {days}
          </bdi>
        </div>
        <progress value={elapsed} max={days} aria-label="الأيام المنقضية" />
      </div>
      <div className="d-stats">
        <div>
          <span>مداخيل {monthName}</span>
          <bdi>{mad(earned)}</bdi>
        </div>
        <div>
          <span>مصاريف {monthName}</span>
          <bdi>{mad(spent)}</bdi>
        </div>
        <div>
          <span>الديون المتبقية</span>
          <bdi>{mad(totals.debt)}</bdi>
        </div>
      </div>
    </section>
  );
}

const shortcuts = [
  ["earned", "تسجيل مدخول", ArrowDownLeft],
  ["cost", "تسجيل مصروف", ArrowUpRight],
  ["pay", "تسديد دين", HandCoins],
  ["reading", "تحديث الأعضاء", UsersRound],
  ["achievement", "تسجيل إنجاز", Medal],
  ["treatment", "جلسة بروتين الشعر", Scissors],
] as const;
type Shortcut = (typeof shortcuts)[number][0];
function QuickActions({ context, data }: { context: Context; data: Summary }) {
  const {
    book: { entries },
    show,
  } = context;
  const [picker, setPicker] = useState<Shortcut>();
  const [selected, setSelected] = useState<Goal>();
  const goals = entries.filter(isGoal);
  const choices = (key: Shortcut) =>
    goals.filter(
      (g) =>
        key === "achievement" ||
        (key === "reading" && g.mode === "members") ||
        (key === "treatment" && g.mode === "care"),
    );
  function close() {
    setPicker(undefined);
    setSelected(undefined);
  }
  function launch(k: Kind, g?: Goal) {
    close();
    show(k, undefined, g, k === "task" ? { done: true } : undefined);
  }
  function click(key: Shortcut) {
    if (
      key === "earned" ||
      key === "cost" ||
      (key === "pay" && data.totals.debt > 0n)
    )
      return launch(key);
    const eligible = choices(key);
    if (
      (key === "treatment" || key === "reading") &&
      eligible.length === 1 &&
      (key !== "reading" ||
        entries.some((e) => e.kind === "group" && e.goal === eligible[0]!.id))
    )
      return launch(key, eligible[0]);
    setPicker(key);
  }
  return (
    <>
      <div className="d-actions" role="group" aria-label="إجراءات سريعة">
        {shortcuts.map(([key, label, Icon]) => (
          <button key={key} onClick={() => click(key)}>
            <Icon size={20} strokeWidth={1.6} />
            {label}
          </button>
        ))}
      </div>
      {picker && (
        <Drawer
          title={shortcuts.find((s) => s[0] === picker)![1]}
          close={close}
        >
          <div className="d-options">
            {picker === "pay" ? (
              <p>لا توجد ديون قائمة للتسديد.</p>
            ) : selected ? (
              <>
                <h3>{selected.name}</h3>
                {actions[selected.mode]
                  .filter(
                    (k) =>
                      selected.mode !== "team" ||
                      k === "staff" ||
                      entries.some(
                        (e) => e.goal === selected.id && e.kind === "staff",
                      ),
                  )
                  .map((k) => (
                    <button key={k} onClick={() => launch(k, selected)}>
                      {kinds[k]}
                      <ArrowLeft size={16} />
                    </button>
                  ))}
              </>
            ) : (
              <>
                {picker === "achievement" && <p>اختر الهدف لتسجيل تقدّمك.</p>}
                {!choices(picker).length && (
                  <p>
                    أضف{" "}
                    {picker === "treatment"
                      ? "هدف العناية"
                      : picker === "reading"
                        ? "هدف نمو العضويات"
                        : "هدفًا"}{" "}
                    في «أهدافي» أولًا.
                  </p>
                )}
                {choices(picker).map((g) => {
                  const missing =
                    picker === "reading" &&
                    !entries.some((e) => e.kind === "group" && e.goal === g.id);
                  return (
                    <button
                      key={g.id}
                      onClick={() =>
                        picker === "achievement"
                          ? setSelected(g)
                          : launch(missing ? "group" : picker, g)
                      }
                    >
                      {g.name}
                      {missing && " · إضافة مجموعة"}
                      <ArrowLeft size={16} />
                    </button>
                  );
                })}
                <a href="#goals">عرض جميع الأهداف</a>
              </>
            )}
          </div>
        </Drawer>
      )}
    </>
  );
}

function PinEditor({
  book,
  save,
  busy,
  close,
}: {
  book: Book;
  save: Save;
  busy: boolean;
  close: () => void;
}) {
  const [list, setList] = useState(() => pinnedGoals(book));
  function move(i: number, step: number) {
    const next = [...list];
    next.splice(i, 1);
    next.splice(i + step, 0, list[i]!);
    setList(next);
  }
  const unpinned = book.entries
    .filter(isGoal)
    .filter((g) => !list.some((a) => a.id === g.id));
  return (
    <Drawer title="تثبيت الأهداف وترتيبها" close={close}>
      <div className="d-options">
        {list.map((g, i) => (
          <div key={g.id}>
            <span>{g.name}</span>
            <button
              aria-label={"رفع " + g.name}
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              <ChevronUp size={18} />
            </button>
            <button
              aria-label={"خفض " + g.name}
              disabled={i === list.length - 1}
              onClick={() => move(i, 1)}
            >
              <ChevronDown size={18} />
            </button>
            <button
              aria-label={"إلغاء تثبيت " + g.name}
              onClick={() => setList(list.filter((a) => a.id !== g.id))}
            >
              <PinOff size={16} />
            </button>
          </div>
        ))}
        {!!unpinned.length && <h3>أهداف أخرى</h3>}
        {unpinned.map((g) => (
          <button
            key={g.id}
            aria-label={"تثبيت " + g.name}
            onClick={() => setList([...list, g])}
          >
            {g.name}
            <Pin size={16} />
          </button>
        ))}
      </div>
      <button
        disabled={busy}
        className="primary d-apply"
        onClick={async () => {
          await save({ pins: list.map((g) => g.id) });
          close();
        }}
      >
        حفظ الترتيب
      </button>
    </Drawer>
  );
}
function Pinned({
  context: { book },
  open,
  save,
  busy,
  data,
}: Props & { data: Summary }) {
  const [manage, setManage] = useState(false);
  const pins = pinnedGoals(book);
  return (
    <section className="d-pins">
      <div className="d-heading">
        <h2>الأهداف المثبتة</h2>
        {book.entries.some(isGoal) && (
          <button onClick={() => setManage(true)}>
            <Pin size={15} />
            تثبيت وترتيب
          </button>
        )}
      </div>
      {manage && (
        <PinEditor
          book={book}
          save={save}
          busy={busy}
          close={() => setManage(false)}
        />
      )}
      {!pins.length && <p>لا توجد أهداف مثبتة.</p>}
      {pins.map((g) => {
        const p = progress(g, book, data.totals);
        const purchase = g.mode === "purchase";
        const budget = amount(g);
        const capacity = coverage(data.totals.cash, budget);
        return (
          <button key={g.id} className="d-goal" onClick={() => open(g)}>
            <Art goal={g} />
            <span className="d-info">
              <strong>
                <bdi>{g.name}</bdi>
              </strong>
              {p.done ? (
                <span className="d-done">
                  <Check size={16} />
                  {purchase ? "تم الشراء" : "مكتمل"}
                </span>
              ) : purchase && budget > 0n ? (
                <>
                  <span>
                    الميزانية <bdi>{mad(budget)}</bdi>
                  </span>
                  <span>القدرة المالية</span>
                  <Bar pace={annualPace(g, book)} percent={capacity.percent} />
                  <small>
                    المتبقي <bdi>{mad(capacity.remaining)}</bdi>
                  </small>
                </>
              ) : (
                <>
                  <small>{p.label || modes[g.mode]}</small>
                  {p.unit !== "text" && (
                    <span>
                      <bdi>
                        {p.unit === "money" ? mad(p.value) : number(p.value)}
                      </bdi>
                      {p.target > 0n && (
                        <>
                          {" "}
                          من{" "}
                          <bdi>
                            {p.unit === "money"
                              ? mad(p.target)
                              : number(p.target)}
                          </bdi>
                        </>
                      )}
                    </span>
                  )}
                  <Bar pace={annualPace(g, book)} percent={p.percent} />
                </>
              )}
            </span>
          </button>
        );
      })}
      <a className="d-link" href="#goals">
        عرض جميع الأهداف <ArrowLeft size={15} />
      </a>
    </section>
  );
}
function Change({ value }: { value: bigint | null }) {
  return (
    <bdi
      dir="ltr"
      className={
        value === null || !value ? "" : value > 0n ? "d-positive" : "d-negative"
      }
    >
      {value === null ? "—" : (value > 0n ? "+" : "") + number(value)}
    </bdi>
  );
}
function Groups({ context, month }: { context: Context; month: string }) {
  const {
    book: { entries },
    show,
  } = context;
  const goals = entries.filter(isGoal).filter((g) => g.mode === "members");
  return (
    <section className="d-groups">
      <div className="d-heading">
        <h2>مجموعات فيسبوك</h2>
        <small>نمو الشهر</small>
      </div>
      {!goals.length && <a href="#goals">أضف هدف نمو العضويات</a>}
      {goals.map((g) => {
        const { list, total, growth, points, from } = memberships(
          entries,
          g,
          month,
        );
        return (
          <div key={g.id}>
            {goals.length > 1 && <h3>{g.name}</h3>}
            <div className="d-group-total">
              <span>
                <strong>{total === null ? "—" : number(total)}</strong> من{" "}
                {number(g.count!)} عضوية
              </span>
              <Change value={growth} />
            </div>
            {total !== null && (
              <Bar
                pace={annualPace(g, context.book)}
                percent={rate(total, BigInt(g.count!))}
              />
            )}
            {points.length > 1 && (
              <div className="d-plot">
                <Trend
                  values={points.map((p) => p.value)}
                  days={points.map((p) => p.day)}
                />
                <div dir="ltr">
                  <small>{points[0]!.day}</small>
                  <small>{points.at(-1)!.day}</small>
                </div>
              </div>
            )}
            {list.map(({ group, value, growth, from }) => (
              <div key={group.id} className="d-group">
                {group.photo ? (
                  <GoalImage src={photoUrl(group.photo)} alt="" />
                ) : (
                  <UsersRound size={20} />
                )}
                <span>
                  <bdi>{group.name}</bdi>
                  <small>
                    {value === undefined
                      ? "بانتظار القراءة"
                      : number(value) + " عضو"}
                    {from && (
                      <>
                        {" "}
                        · النمو منذ <bdi>{from}</bdi>
                      </>
                    )}
                  </small>
                </span>
                <Change value={growth} />
                <button
                  aria-label={"تحديث " + group.name}
                  onClick={() =>
                    show("reading", undefined, g, { ref: group.id })
                  }
                >
                  تحديث
                </button>
              </div>
            ))}
            {!list.length ? (
              <button
                className="a-link"
                onClick={() => show("group", undefined, g)}
              >
                إضافة مجموعة
              </button>
            ) : (
              <small>
                العدد مجموع العضويات
                {from && (
                  <>
                    {" "}
                    · صافي التغيّر منذ <bdi>{from}</bdi>
                  </>
                )}
                {growth === null ? " · النمو بانتظار قراءة مرجعية" : ""}
              </small>
            )}
          </div>
        );
      })}
    </section>
  );
}
const icons = {
  negative: Wallet,
  commitment: Coins,
  salary: AlarmClock,
  appointment: CalendarDays,
  goal: Target,
  treatment: CalendarClock,
};
function Alerts({ book, data }: { book: Book; data: Summary }) {
  const alerts = reminders(book, data.totals);
  if (!alerts.length) return null;
  return (
    <section className="d-alerts">
      <div className="d-heading">
        <h2>التنبيهات والالتزامات</h2>
        <small>{alerts.length}</small>
      </div>
      {alerts.map(({ kind, label, date, overdue, value }, i) => {
        const Icon = icons[kind];
        const status =
          kind === "negative"
            ? "راجع التدفقات النقدية"
            : alertTiming(date, book.today);
        return (
          <div key={i} className={"d-alert" + (overdue ? " d-negative" : "")}>
            <Icon size={19} />
            <span>
              {label}
              <small>
                {status}{" "}
                {date && (
                  <>
                    {" "}
                    · <bdi>{date}</bdi>
                  </>
                )}
              </small>
            </span>
            {value !== undefined && <bdi>{mad(value)}</bdi>}
          </div>
        );
      })}
    </section>
  );
}
export function Dashboard(
  props: Props & { refresh: () => Promise<void>; settings: Settings },
) {
  const { context, settings, refresh } = props;
  const { book } = context;
  const data = overview(book, context.totals);
  return (
    <div className="smart">
      <SummaryPanel book={book} data={data} settings={settings} />
      <QuickActions context={context} data={data} />
      <div className="d-layout">
        <Discipline overview year={book.year} refresh={refresh} />
        <Pinned {...props} data={data} />
        <Groups context={context} month={data.month} />
        <section className="d-latest">
          <div className="d-heading">
            <h2>آخر العمليات المالية</h2>
            <a href="#finance/transactions">
              عرض جميع العمليات <ArrowLeft size={15} />
            </a>
          </div>
          <Ledger
            context={context}
            rows={data.totals.ledger
              .filter((m) => m.delta !== 0n)
              .slice(-5)
              .reverse()}
          />
        </section>
      </div>
      <Alerts book={book} data={data} />
    </div>
  );
}
