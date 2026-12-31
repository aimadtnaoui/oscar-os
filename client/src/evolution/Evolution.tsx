import { Records } from "./Records";
import { general } from "../history/engine";
import { replay } from "../history/request";
import { useCallback, useEffect, useRef, useState } from "react";
import { SlidersHorizontal, ChevronLeft, ChevronRight } from "lucide-react";
import { request } from "../access";
import {
  axes,
  available,
  visible,
  intervals,
  registry,
  type Layout,
  type Frame,
  type Axis,
  type Interval,
  type Metric,
} from "../../../shared/evolution";
import { shift } from "../../../shared/discipline";
import { Detail } from "./Detail";
import { Preferences } from "./Settings";
import "./evolution.css";

type Query = { axis?: Axis; period?: Interval; focus?: string };
export default function Evolution({
  year,
  refresh,
}: {
  year: number;
  refresh: () => Promise<void>;
}) {
  const [frame, set] = useState<Frame>(),
    [error, fail] = useState(""),
    [loading, wait] = useState(true);
  const [metric, choose] = useState<Metric>(),
    [settings, manage] = useState(false),
    [saved, done] = useState(false);
  const last = useRef<Query>({}),
    serial = useRef(0);
  const read = useCallback(
    async (q: Query) => {
      const id = ++serial.current;
      last.current = q;
      wait(true);
      fail("");
      try {
        const response = await request("evolution", { year, ...q });
        if (id !== serial.current) return;
        if (response.status === 401 || response.status === 409) await refresh();
        if (!response.ok) throw Error();
        const data: Frame = await response.json();
        if (id === serial.current) set(data);
      } catch {
        if (id === serial.current)
          fail("تعذّر تحميل المؤشرات. تحقق من الاتصال.");
      } finally {
        if (id === serial.current) wait(false);
      }
    },
    [year, refresh],
  );
  useEffect(() => {
    const timer = setTimeout(() => void read({}), 0);
    const cancel = () => {
      serial.current++;
    };
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [read]);
  useEffect(() => {
    if (!frame) return;
    const reload = () => {
      if (!document.hidden && !settings && !loading) void read(last.current);
    };
    const timer = setTimeout(reload, frame.refreshMs + 100);
    document.addEventListener("visibilitychange", reload);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [frame, read, settings, loading]);
  if (error)
    return (
      <div className="ev">
        <p role="alert">{error}</p>
        <button onClick={() => void read(last.current)}>إعادة المحاولة</button>
      </div>
    );
  if (!frame) return <p role="status">جارٍ تحميل المؤشرات…</p>;
  const f = frame,
    { layout: l, axis, period } = frame;
  const metrics = visible(l, axis);
  const m =
    metric &&
    metrics.includes(metric) &&
    registry[metric].periods.includes(period)
      ? metric
      : metrics.find((k) => registry[k].periods.includes(period))!;
  const def = registry[m];
  const change = (q: Query, id?: Metric) => {
    done(false);
    choose(id);
    void read(q);
  };
  const focus = last.current.focus;
  const select = (id: Metric) => {
    const allowed = registry[id].periods;
    if (allowed.includes(period)) choose(id);
    else
      change(
        { axis, period: allowed.includes("year") ? "year" : allowed[0]! },
        id,
      );
  };
  const navigate = (d: string) => change({ axis, period, focus: d }, m);
  const prev = shift(f.start, -1),
    next = shift(f.end, 1);
  const save = async (layout: Layout) => {
    const finish = general.begin();
    const res = await request("evolution", {
      revision: f.revision,
      save: layout,
    }).catch(() => null);
    const before = f.revision;
    finish(
      res?.ok
        ? {
            scope: "evolution",
            before,
            after: before + 1,
            async run(redo, revision) {
              return (
                await replay<{ revision: number }>("evolution", {
                  revision,
                  save: redo ? layout : l,
                })
              ).revision;
            },
          }
        : undefined,
    );
    if (res?.status === 401) await refresh();
    if (res?.status === 409)
      throw Error("تغيّرت التفضيلات على جهاز آخر. أعد تحميل الصفحة قبل الحفظ.");
    if (!res?.ok) throw Error("تعذّر حفظ التفضيلات. أعد المحاولة.");
    manage(false);
    done(true);
    choose(undefined);
    await read({});
  };
  const labels = available(l);
  return (
    <section className="ev" aria-busy={loading}>
      <div className="ev-head">
        <div className="ev-selects">
          <select
            aria-label="المجال"
            value={axis}
            onChange={(e) => change({ axis: e.target.value as Axis })}
          >
            {labels.map((a) => (
              <option key={a} value={a}>
                {axes[a]}
              </option>
            ))}
          </select>
          <select
            aria-label="المؤشر"
            value={m}
            onChange={(e) => select(e.target.value as Metric)}
          >
            {metrics.map((k) => (
              <option key={k} value={k}>
                {registry[k].title}
              </option>
            ))}
          </select>
        </div>
        <div className="ev-tabs">
          {labels.map((a) => (
            <button
              key={a}
              aria-pressed={a === axis}
              onClick={() => {
                if (a !== axis) change({ axis: a });
              }}
            >
              {axes[a]}
            </button>
          ))}
        </div>
        <button
          className="ev-config"
          aria-label="تخصيص المؤشرات"
          title="تخصيص المؤشرات"
          onClick={() => manage(true)}
        >
          <SlidersHorizontal size={18} />
        </button>
      </div>
      {saved && <small role="status">تم حفظ التفضيلات</small>}
      <div className="ev-layout">
        <div className="ev-menu">
          {metrics.map((k, i) => (
            <button key={k} aria-pressed={k === m} onClick={() => select(k)}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              {registry[k].title}
            </button>
          ))}
        </div>
        <section className="ev-main">
          <div className="ev-between">
            <h2>{def.title}</h2>
            <div className="ev-periods">
              {def.periods.map((p) => (
                <button
                  key={p}
                  aria-pressed={p === period}
                  onClick={() => {
                    if (p !== period)
                      change(
                        { axis, period: p, ...(focus ? { focus } : {}) },
                        m,
                      );
                  }}
                >
                  {intervals[p]}
                </button>
              ))}
            </div>
          </div>
          <div className="ev-range">
            {period !== "all" && period !== "year" && (
              <button
                aria-label="الفترة السابقة"
                disabled={!prev.startsWith(String(year)) || f.end < f.start}
                onClick={() => navigate(prev)}
              >
                <ChevronRight size={16} />
              </button>
            )}
            {f.start <= f.end && (
              <time dir="ltr">
                {f.start} — {f.end}
              </time>
            )}
            {period !== "all" && period !== "year" && (
              <button
                aria-label="الفترة التالية"
                disabled={!next.startsWith(String(year)) || f.end >= f.today}
                onClick={() => navigate(next)}
              >
                <ChevronLeft size={16} />
              </button>
            )}
            {f.start <= f.end &&
              f.end === f.today &&
              !f.end.endsWith("12-31") && <small>حتى اليوم</small>}
          </div>
          {loading ? (
            <p className="ev-empty" role="status">
              جارٍ تحديث المؤشرات…
            </p>
          ) : (
            <Detail
              key={[axis, m, period, f.start].join("-")}
              frame={f}
              metric={m}
            />
          )}
          <footer>
            {f.notes?.[m] && <p>{f.notes[m]}</p>}
            {m === "target" && (
              <p>يُقاس رصيد كل فترة بمستهدف السنة المسجّل حاليًا.</p>
            )}
            {period === "all" &&
              f.end === f.today &&
              !f.end.endsWith("12-31") && (
                <p>
                  السنة الجارية غير مكتملة. تعرض كل نقطة حصيلة سنتها حتى التاريخ
                  المحدد.
                </p>
              )}
            {axis === "groups" && (
              <p>العضويات قد تشمل الشخص نفسه في أكثر من مجموعة.</p>
            )}
            <span>المصدر · {def.source}</span>
          </footer>
        </section>
      </div>
      {settings && (
        <Preferences initial={l} close={() => manage(false)} save={save} />
      )}
      <Records year={year} />
    </section>
  );
}
