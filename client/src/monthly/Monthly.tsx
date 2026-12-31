import { useEffect, useState, useRef } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
} from "lucide-react";
import {
  adjacent,
  firstMonth,
  lastMonth,
  monthEnd,
  monthKey,
  pace,
  sources,
  type MonthlyFrame,
  type Core,
  type MonthlyGoal,
} from "../../../shared/monthly";
import { Drawer } from "../annual/Elements";
import { Bar } from "../annual/Details";
import { Levels } from "./Levels";
import { moneyNumber, mad } from "../annual/common";
import { useTarget } from "../search/navigation";
import { general, Blocked } from "../history/engine";
import { replay } from "../history/request";
import { Chart } from "./Chart";
import { GoalForm, LogForm, ReviewForm, type Save } from "./Forms";

const path = "#goals/monthly/";
const label = (month: string) =>
  new Date(month + "-01T12:00Z").toLocaleDateString("ar-MA", {
    month: "long",
    year: "numeric",
    timeZone: "Africa/Casablanca",
  });
const message = (e: unknown) =>
  e instanceof Blocked
    ? e.message
    : "تعذّر الوصول إلى خطة الشهر. تحقق من الاتصال ثم أعد المحاولة.";
type View =
  "new" | "details" | "edit" | "log" | "remove" | "delete" | "review" | "copy";
type Open = { view: View; goal?: string; item?: string | undefined };
type Saved = MonthlyFrame & { signature: string };

function format(g: MonthlyGoal, n: string) {
  return g.unit === "درهم" ? mad(n) : moneyNumber(n) + " " + g.unit;
}
function Progress({
  data,
  g,
  detail = false,
}: {
  data: MonthlyFrame;
  g: MonthlyGoal;
  detail?: boolean;
}) {
  const score = data.series[g.id]!;
  const { value, percent, done, unknown } = score;
  const clean = g.source === "clean",
    check = g.source === "check",
    future = data.month > data.today.slice(0, 7);
  const waiting = unknown
    ? "بانتظار بيانات موثقة"
    : future
      ? "لم يبدأ الشهر"
      : done
        ? "محقق"
        : score.pending
          ? score.closed
            ? "ملتزم حتى الآن"
            : g.source === "discipline"
              ? "نتيجة مؤقتة"
              : "غير محقق"
          : "";
  return (
    <>
      <div className="a-line">
        <span>
          {clean ? (
            future ? (
              "صفر قروض"
            ) : unknown ? (
              "يوجد اقتراض بلا تاريخ"
            ) : (
              Number(value) / 100 + " قروض جديدة"
            )
          ) : check ? (
            (g.logs[0]?.day ?? "بانتظار الإنجاز")
          ) : g.target === "0" ? (
            g.source === "pay" ? (
              "لا ديون قائمة"
            ) : data.awards.filter((a) => a.kind === g.source).length === 3 ? (
              "اكتملت المستويات"
            ) : (
              "لا مستهدف إضافي لهذا الشهر"
            )
          ) : (
            <>
              {" "}
              <bdi>
                {unknown || future
                  ? "—"
                  : g.unit === "درهم"
                    ? mad(value)
                    : moneyNumber(value)}
              </bdi>{" "}
              من {format(g, g.target)}
            </>
          )}
        </span>
        <small>{waiting}</small>
      </div>
      {!check && !clean && (
        <Bar
          percent={percent}
          pace={
            detail
              ? pace(data.month + "-01", monthEnd(data.month), data.today)
              : undefined
          }
        />
      )}
    </>
  );
}
export default function Monthly() {
  const target = useTarget();
  const [, , requested, linked] = location.hash.split("/");
  const selected =
    linked ??
    (target?.section === "monthly" && target.id.startsWith(requested + "/")
      ? target.id.split("/")[1]
      : undefined);
  const month = monthKey.safeParse(requested).data;
  const [data, setData] = useState<MonthlyFrame>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [count, refresh] = useState(0);
  const [open, show] = useState<Open | undefined>(() =>
    selected === "review"
      ? { view: "review" }
      : selected
        ? { view: "details", goal: selected }
        : undefined,
  );
  const live = useRef(false);
  const rollover = useRef(0);
  useEffect(() => {
    if (data) rollover.current = Date.now() + data.refreshMs;
  }, [data]);
  // A read that started before editing must not advance the revision of a draft.
  const generation = useRef(0);
  function openPanel(view: Open) {
    generation.current++;
    setError("");
    show(view);
  }
  useEffect(() => {
    live.current = true;
    const ticket = ++generation.current;
    void replay<MonthlyFrame>("monthly", { month })
      .then((next) => {
        if (live.current && ticket === generation.current) {
          setData(next);
          setError("");
        }
      })
      .catch((e) => {
        if (live.current && ticket === generation.current) setError(message(e));
      });
    return () => {
      live.current = false;
    };
  }, [month, count]);
  useEffect(() => {
    if (!data || pending || (open && open.view !== "details")) return;
    const update = () => refresh((n) => n + 1);
    const timer = setTimeout(
      update,
      Math.max(0, rollover.current - Date.now()),
    );
    const focus = () => {
      if (document.visibilityState === "visible") update();
    };
    document.addEventListener("visibilitychange", focus);
    const channels =
      "BroadcastChannel" in window
        ? ["oscar-monthly", "oscar-annual", "oscar-discipline"].map(
            (name) => new BroadcastChannel(name),
          )
        : [];
    for (const channel of channels) channel.onmessage = update;
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", focus);
      for (const channel of channels) channel.close();
    };
  }, [data, pending, open]);
  if (!data)
    return error ? (
      <p role="alert">
        {error} <a href="#goals/monthly">الشهر الحالي</a>{" "}
        <button onClick={() => refresh((n) => n + 1)}>إعادة المحاولة</button>
      </p>
    ) : (
      <p role="status">جارٍ تحميل الخطة…</p>
    );
  const { month: m, today, plan, completed, series } = data;
  const next = adjacent(m, true),
    future = m > today.slice(0, 7),
    canAdvance = m < lastMonth(today);
  const goals = [...data.core, ...plan.goals];
  const g = goals.find((x) => x.id === open?.goal),
    item = g?.logs.find((l) => l.id === open?.item);
  function close() {
    if (pending) return;
    show(undefined);
    setError("");
    if (selected) history.replaceState(null, "", path + m);
    refresh((n) => n + 1);
  }
  const save: Save = async (change, chosen = m) => {
    if (pending) return;
    generation.current++;
    const copy = change.action === "copy";
    const dest = copy ? next : chosen;
    const finish = general.begin();
    setPending(true);
    setError("");
    try {
      const other = dest !== m;
      const destination = other
        ? await replay<MonthlyFrame>("monthly", { month: dest })
        : data;
      const revision = copy ? data.nextRevision : destination.revision;
      const request = crypto.randomUUID();
      const saved = await replay<Saved>("monthly", {
        month: dest,
        revision,
        request,
        change,
      });
      const inverse = {
        before: destination.plan,
        after: saved.plan,
        signature: saved.signature,
      };
      finish({
        scope: "monthly:" + dest,
        before: revision,
        after: saved.revision,
        async run(redo, revision, request) {
          const result = await replay<MonthlyFrame>("monthly", {
            month: dest,
            revision,
            request,
            change: { action: "replay", ...inverse, redo },
          });
          return result.revision;
        },
      });
      if ("BroadcastChannel" in window) {
        const c = new BroadcastChannel("oscar-monthly");
        c.postMessage("change");
        c.close();
      }
      if (!live.current) return;
      if (other) {
        location.assign(
          path +
            dest +
            "/" +
            (change.action === "save" ? change.goal.id : request),
        );
        return;
      }
      setData(saved);
      if (
        change.action === "save" ||
        change.action === "log" ||
        change.action === "remove"
      ) {
        const id = change.action === "save" ? change.goal.id : change.id;
        show({ view: "details", goal: id });
      } else {
        show(undefined);
        if (selected) history.replaceState(null, "", path + m);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      finish();
      setPending(false);
    }
  };
  const dialog = () => {
    if (!open) return null;
    const panel = (title: string, content: React.ReactNode) => (
      <Drawer key={open.view} title={title} close={close}>
        <div className="mp" inert={pending}>
          {content}
        </div>
        {error && <p role="alert">{error}</p>}
        {pending && <p role="status">جارٍ الحفظ…</p>}
      </Drawer>
    );
    if (open.view === "new")
      return panel(
        "هدف جديد · " + label(m),
        <GoalForm data={data} save={save} />,
      );
    if (open.view === "review" && !future)
      return panel(
        "مراجعة " + label(m),
        <ReviewForm data={data} save={save} />,
      );
    if (!g) return panel("خطة الشهر", <p>لم يعد هذا السجل متاحًا.</p>);
    const id = g.id;
    const core = data.core.includes(g);
    const target = core ? data.targets[g.source as Core] : undefined;
    const go = (view: View, item?: string) => {
      openPanel({ view, goal: id, item });
    };
    if (open.view === "edit")
      return panel("تعديل الهدف", <GoalForm data={data} save={save} g={g} />);
    if (open.view === "log")
      return panel(
        item ? "تعديل الإنجاز" : "تسجيل إنجاز",
        <LogForm data={data} save={save} g={g} item={item} />,
      );
    if (open.view === "copy")
      return panel(
        "التخطيط لشهر " + label(next),
        <>
          <p>
            إضافة «{g.title}» بنفس المستهدف دون نقل التسجيلات؟ تبقى نتائج{" "}
            {label(m)} محفوظة ويمكن تعديل الخطة الجديدة.
          </p>
          {g.annual && next.slice(0, 4) !== m.slice(0, 4) && (
            <p>يبدأ الهدف مستقلًا في السنة الجديدة.</p>
          )}
          <button
            className="primary"
            onClick={() =>
              void save({ action: "copy", id, previous: data.revision })
            }
          >
            تأكيد النقل
          </button>
          <button onClick={() => go("details")}>تركه في الشهر السابق</button>
        </>,
      );
    if (open.view === "delete" || open.view === "remove")
      return panel(
        "تأكيد الحذف",
        <>
          <p>
            {item
              ? "حذف هذا الإنجاز من سجل الهدف؟"
              : "حذف الهدف الشهري وتسجيلاته اليدوية؟ تبقى سجلات الأقسام الأخرى محفوظة."}
          </p>
          <div className="a-line">
            <button onClick={() => go("details")}>إلغاء</button>
            <button
              className="a-danger"
              onClick={() =>
                void save(
                  item
                    ? { action: "remove", id, log: item.id }
                    : { action: "delete", id },
                )
              }
            >
              تأكيد الحذف
            </button>
          </div>
        </>,
      );
    return panel(
      g.title,
      <>
        <div className="a-line">
          <small>{label(m)}</small>
          {!core && (
            <button onClick={() => go("edit")}>
              <Pencil size={15} /> تعديل الهدف
            </button>
          )}
        </div>
        {g.annual && (
          <p>
            الهدف السنوي ·{" "}
            {data.links.find((l) => l.id === g.annual)?.name ?? "غير متاح"}
          </p>
        )}
        <p>{sources[g.source]}</p>
        {g.note && <p>{g.note}</p>}
        {g.reminder && (
          <small>
            التذكير · <bdi>{g.reminder.replace("T", " ")}</bdi>
          </small>
        )}
        <Progress data={data} g={g} detail />
        {target && (
          <small>
            الخطة الأصلية · {format(g, target.original)}{" "}
            {target.initial &&
              target.initial !== target.adjusted &&
              " · قبل التصحيح " + format(g, target.initial)}
            {target.level
              ? " · المستوى " + target.level.toLocaleString("de-DE")
              : ""}
          </small>
        )}
        {g.source !== "check" && g.source !== "clean" && g.target !== "0" && (
          <Chart month={m} g={g} score={series[id]!} today={today} />
        )}
        {target && (g.source === "growth" || g.source === "net") && (
          <Levels
            awards={data.awards}
            kind={g.source}
            current={data.current[g.source]}
          />
        )}
        {core && g.source === "pay" && (
          <p>الديون المتبقية · {mad(data.debt)}</p>
        )}
        {g.source === "check" && !future && (
          <button
            className="primary"
            onClick={() =>
              g.logs.length
                ? go("remove", g.logs[0]!.id)
                : today > monthEnd(m)
                  ? go("log")
                  : void save({
                      action: "log",
                      id,
                      item: {
                        id: crypto.randomUUID(),
                        day: today,
                        value: "100",
                        note: "",
                      },
                    })
            }
          >
            {g.logs.length ? "إلغاء تأكيد الإنجاز" : "تأكيد الإنجاز"}
          </button>
        )}
        {g.source === "check" && g.logs[0] && (
          <button onClick={() => go("log", g.logs[0]!.id)}>
            تعديل التاريخ والملاحظة
          </button>
        )}
        {g.source === "manual" && !future && (
          <>
            <button className="primary" onClick={() => go("log")}>
              <Plus size={17} /> تسجيل إنجاز
            </button>
            {g.logs
              .toSorted((a, b) => b.day.localeCompare(a.day))
              .map((l) => (
                <div className="mp-log" key={l.id}>
                  <div>
                    <bdi>{l.day}</bdi> · {format(g, l.value)}
                    <small>{l.note}</small>
                  </div>
                  <button
                    aria-label="تعديل الإنجاز"
                    onClick={() => go("log", l.id)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    aria-label="حذف الإنجاز"
                    onClick={() => go("remove", l.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
          </>
        )}
        {!core && (
          <div className="a-line mp-end">
            {canAdvance &&
              !series[id]!.done &&
              (data.copied.includes(id) ? (
                <small>نُقل إلى {label(next)}</small>
              ) : (
                <button className="a-link" onClick={() => go("copy")}>
                  نقل إلى {label(next)} <ArrowLeft size={16} />
                </button>
              ))}
            <button onClick={() => go("delete")}>حذف الهدف الشهري</button>
          </div>
        )}
      </>,
    );
  };
  return (
    <section className="annual mp">
      <div className="a-line mp-head">
        <div className="mp-month">
          <button
            disabled={m === firstMonth}
            onClick={() => location.assign(path + adjacent(m, false))}
            aria-label="الشهر السابق"
          >
            <ChevronRight size={19} />
          </button>
          <h2>{label(m)}</h2>
          <button
            disabled={!canAdvance}
            onClick={() => location.assign(path + next)}
            aria-label="الشهر التالي"
          >
            <ChevronLeft size={19} />
          </button>
        </div>
        <button className="mp-add" onClick={() => openPanel({ view: "new" })}>
          <Plus size={17} />
          إضافة هدف
        </button>
      </div>
      {month && m !== today.slice(0, 7) && (
        <a href="#goals/monthly">العودة للشهر الحالي</a>
      )}
      {error && !open && <p role="alert">{error}</p>}
      {goals.length ? (
        <>
          <p>
            المحددة {goals.length} · المحققة {completed} · غير المكتملة{" "}
            {goals.length - completed}
          </p>
          <div className="mp-grid mp-core">
            {data.core.map((goal) => (
              <button
                className="mp-fixed"
                key={goal.id}
                onClick={() => openPanel({ view: "details", goal: goal.id })}
              >
                <div className="a-line">
                  <strong>{goal.title}</strong>
                  <ChevronLeft size={16} />
                </div>
                <Progress data={data} g={goal} />
              </button>
            ))}
          </div>
          {!!plan.goals.length && <h3>أهداف إضافية</h3>}
          <div className="mp-grid">
            {plan.goals.map((goal) => (
              <button
                key={goal.id}
                className="mp-card"
                onClick={() => openPanel({ view: "details", goal: goal.id })}
              >
                <div className="a-line">
                  <strong>{goal.title}</strong>
                  <ChevronLeft size={16} />
                </div>
                <small>{sources[goal.source]}</small>
                <Progress data={data} g={goal} />
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="mp-empty">لم تحدّد أهدافًا لهذا الشهر بعد.</p>
      )}
      {!future && (
        <button
          className="mp-review"
          onClick={() => openPanel({ view: "review" })}
        >
          <CalendarDays size={19} />
          المراجعة الشهرية
          <small>
            {plan.review?.complete
              ? "مكتملة"
              : plan.review
                ? "مسودة"
                : "لم تبدأ"}
          </small>
          <ChevronLeft size={18} />
        </button>
      )}
      {dialog()}
    </section>
  );
}
