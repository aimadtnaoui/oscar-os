import { useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Pencil,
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
} from "../../../shared/discipline";
import { Calendar, Editor, Feedback, fullDate, states } from "./Dialogs";
import { Dial, Overview, RatesList } from "./Indicators";
import { useJournal, type Log } from "./useJournal";
import "./discipline.css";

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
  const [panel, setPanel] = useState<Panel>();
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
                    {(state === "off" ||
                      state === "missed" ||
                      h.last === day) && (
                      <small>
                        {h.last === day ? "آخر يوم" : states[state]}
                      </small>
                    )}
                  </span>
                </button>
                <button
                  className="line-tool"
                  aria-label={"تقويم " + name}
                  title="تقويم العادة"
                  onClick={() => open({ type: "calendar", id: h.id })}
                >
                  <CalendarDays size={19} />
                </button>
                {!h.last ? (
                  <button
                    className="line-tool"
                    aria-label={"تعديل " + name}
                    title="تعديل العادة"
                    onClick={() => open({ type: "edit", id: h.id })}
                  >
                    <Pencil size={17} />
                  </button>
                ) : (
                  <span className="line-tool" />
                )}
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
  if (overview)
    return (
      <>
        <Overview data={data} day={anchor(year, data.today)} />
        {log.error && <Feedback log={log} />}
      </>
    );
  return <Book data={data} log={log} />;
}
