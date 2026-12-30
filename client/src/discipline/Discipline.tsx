import { useHold } from "../history/controls";
import { useTarget } from "../search/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Ellipsis,
  Plus,
} from "lucide-react";
import {
  dayNames,
  shift,
  weekday,
  anchor,
  periods,
  status,
  editable,
  versionAt,
  firstDay,
  type Journal,
  type Habit,
} from "../../../shared/discipline";
import { Calendar, Editor, Feedback, fullDate, states } from "./Dialogs";
import { Dial, RatesList } from "./Indicators";
import { useJournal, type Log } from "./useJournal";
import "./discipline.css";

function Mark({
  log,
  h,
  day,
  today,
}: {
  log: Log;
  h: Habit;
  day: string;
  today: string;
}) {
  const state = status(h, day, today);
  const name = versionAt(h, day).name;
  return (
    <button
      className="mark"
      disabled={!editable(state) || log.busy}
      aria-pressed={state === "done"}
      aria-label={name + "، " + states[state]}
      onClick={() =>
        void log.save({
          kind: "mark",
          id: h.id,
          day,
          done: state !== "done",
        })
      }
    >
      <span className="mark-box">
        {state === "done" && <Check size={17} />}
      </span>
      <span>
        <bdi>{name}</bdi>
        {(state === "off" || state === "missed" || h.last === day) && (
          <small>{h.last === day ? "آخر يوم" : states[state]}</small>
        )}
      </span>
    </button>
  );
}

function Week({
  data,
  day,
  select,
}: {
  data: Journal;
  day: string;
  select: (day: string) => void;
}) {
  const monday = shift(day, -weekday(day));
  const first = data.year + "-01-01",
    last = data.year + "-12-31";
  const previous = shift(day, -7),
    next = shift(day, 7);
  return (
    <div className="week">
      <button
        aria-label="الأسبوع السابق"
        disabled={monday <= first}
        onClick={() => select(previous < first ? first : previous)}
      >
        <ChevronRight size={18} />
      </button>
      {dayNames.map((label, i) => {
        const date = shift(monday, i);
        const inYear = date >= first && date <= last && weekday(date) === i;
        return inYear ? (
          <button
            key={label}
            data-future={date > data.today || undefined}
            aria-current={date === data.today ? "date" : undefined}
            aria-pressed={day === date}
            aria-label={fullDate(date)}
            onClick={() => select(date)}
          >
            <span>{label}</span>
            <b>{Number(date.slice(-2))}</b>
          </button>
        ) : (
          <i key={label} />
        );
      })}
      <button
        aria-label="الأسبوع التالي"
        disabled={shift(monday, 6) >= last}
        onClick={() => select(next > last ? last : next)}
      >
        <ChevronLeft size={18} />
      </button>
    </div>
  );
}

type Panel = { type: "calendar"; id: number } | { type: "edit"; id?: number };
function Book({ log, data }: { log: Log; data: Journal }) {
  const { today, year, habits } = data;
  const [selected, setSelected] = useState<string>();
  const day = selected ?? anchor(year, today);
  const current = day === today;
  const hit = useTarget();
  const [panel, setPanel] = useState<Panel | undefined>(() =>
    hit?.section === "habits" && (!hit.year || hit.year === year)
      ? { type: "calendar", id: Number(hit.id) }
      : undefined,
  );
  useHold(panel?.type === "edit");
  const target = habits.find((h) => h.id === panel?.id);
  const values = periods(habits, day, today);
  const visible = habits.filter((h) => status(h, day, today) !== "outside");
  const open = (p: Panel) => {
    log.clear();
    setPanel(p);
  };
  const close = () => {
    setPanel(undefined);
    if (log.error && !log.offline) log.clear();
  };
  const select = (date: string) => {
    log.clear();
    setSelected(date === today ? undefined : date);
  };
  return (
    <section className="book">
      <div className="log-tools">
        <div>
          <h2>
            {dayNames[weekday(day)]}، {fullDate(day)}
          </h2>
          {!current && today.startsWith(String(year)) && (
            <button className="back-today" onClick={() => select(today)}>
              اليوم
            </button>
          )}
        </div>
        <button className="new-habit" onClick={() => open({ type: "edit" })}>
          <Plus size={18} />
          إضافة عادة
        </button>
      </div>
      <div className="book-layout">
        <div className="stat-column">
          <div className="gauge">
            <h2>التزام {current ? "اليوم" : "اليوم المحدّد"}</h2>
            <Dial score={values.day} />
          </div>
          <RatesList values={values} />
        </div>
        <div className="day-entries">
          <Week day={day} select={select} data={data} />
          {today < firstDay ? (
            <p>يبدأ تسجيل الإنجاز في 1 يناير 2027.</p>
          ) : day > today ? (
            <p>يفتح التسجيل في موعده بتوقيت المغرب.</p>
          ) : !visible.length ? (
            <p>لا توجد عادات لهذا التاريخ.</p>
          ) : null}
          {visible.map((h) => {
            const state = status(h, day, today);
            const name = versionAt(h, day).name;
            return (
              <div key={h.id} className="habit-line" data-state={state}>
                <Mark log={log} h={h} day={day} today={today} />
                <details
                  name="habit-actions"
                  className="habit-actions"
                  onBlur={(e) => {
                    if (
                      e.relatedTarget &&
                      !e.currentTarget.contains(e.relatedTarget)
                    )
                      e.currentTarget.open = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.currentTarget.open = false;
                      e.currentTarget.querySelector("summary")?.focus();
                    }
                  }}
                >
                  <summary aria-label={"خيارات " + name}>
                    <Ellipsis size={20} />
                  </summary>
                  <div
                    onClick={(e) =>
                      e.currentTarget
                        .closest("details")
                        ?.removeAttribute("open")
                    }
                  >
                    <button
                      className="line-tool"
                      aria-label={"تقويم " + name}
                      title="تقويم العادة"
                      onClick={() => open({ type: "calendar", id: h.id })}
                    >
                      <CalendarDays size={19} /> التقويم
                    </button>
                    {!h.last ? (
                      <button
                        className="line-tool"
                        aria-label={"تعديل " + name}
                        title="تعديل العادة"
                        onClick={() => open({ type: "edit", id: h.id })}
                      >
                        <Pencil size={17} /> تعديل
                      </button>
                    ) : null}
                  </div>
                </details>
              </div>
            );
          })}
          {!panel && <Feedback log={log} />}
        </div>
      </div>
      {panel?.type === "calendar" && target && (
        <Calendar day={day} habit={target} log={log} close={close} />
      )}
      {panel?.type === "edit" && (
        <Editor habit={target} log={log} close={close} />
      )}
    </section>
  );
}

export function Discipline({
  year,
  refresh,
  overview = false,
}: {
  year: number;
  refresh: () => Promise<void>;
  overview?: boolean;
}) {
  const log = useJournal(year, refresh);
  const { data } = log;
  if (!data)
    return log.error ? (
      <Feedback log={log} />
    ) : (
      <p role="status">جارٍ تحميل سجلّ العادات…</p>
    );
  if (overview) {
    const day = anchor(year, data.today);
    const values = periods(data.habits, day, data.today);
    const visible = data.habits.filter(
      (h) => status(h, day, data.today) !== "outside",
    );
    return (
      <section className="discipline-overview">
        <div className="d-heading">
          <a href="#discipline">
            الانضباط اليومي <ArrowLeft size={17} />
          </a>
          <small>{fullDate(day)}</small>
        </div>
        <div className="d-habits">
          <Dial score={values.day} />
          <div>
            {visible.map((h) => (
              <div data-state={status(h, day, data.today)} key={h.id}>
                <Mark log={log} h={h} day={day} today={data.today} />
              </div>
            ))}
            {!visible.length && <p>لا عادات لهذا اليوم.</p>}
          </div>
        </div>
        {day > data.today && <p>يفتح التسجيل في موعده بتوقيت المغرب.</p>}
        <RatesList values={values} />
        <Feedback log={log} />
      </section>
    );
  }
  return <Book data={data} log={log} />;
}
