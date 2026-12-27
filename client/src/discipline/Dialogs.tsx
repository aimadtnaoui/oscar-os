import { useEffect, useState, useRef, type ReactNode } from "react";
import { ChevronRight, ChevronLeft, Trash2, X } from "lucide-react";
import {
  firstDay,
  dayNames,
  shift,
  weekday,
  status,
  editable,
  everyDay,
  periods,
  versionAt,
  type Habit,
} from "../../../shared/discipline";
import { RatesList } from "./Indicators";
import type { Log } from "./useJournal";

export const fullDate = (day: string) =>
  new Intl.DateTimeFormat("ar-MA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(day));
export const states = {
  done: "مكتملة",
  pending: "لم تكتمل بعد",
  off: "يوم راحة",
  outside: "خارج فترة العادة",
  missed: "فائتة",
  future: "قادمة",
};
export function Feedback({ log }: { log: Log }) {
  return (
    <div className="log-message" role="status">
      {log.error ? (
        <span role="alert">
          {log.error}{" "}
          {log.offline && (
            <button onClick={() => void log.retry()}>تحديث السجل</button>
          )}
        </span>
      ) : log.busy ? (
        "جارٍ الحفظ…"
      ) : log.saved ? (
        "تم الحفظ"
      ) : (
        ""
      )}
    </div>
  );
}

export function Modal({
  close,
  title,
  children,
  log,
}: {
  close: () => void;
  title: string;
  children: ReactNode;
  log: Log;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      className="log-dialog"
      ref={ref}
      onCancel={close}
      aria-labelledby="habit-title"
    >
      <div className="dialog-header">
        <h2 id="habit-title">{title}</h2>
        <button className="close" aria-label="إغلاق" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {children}
      <Feedback log={log} />
    </dialog>
  );
}

export function Editor({
  habit,
  log,
  close,
}: {
  habit: Habit | undefined;
  log: Log;
  close: () => void;
}) {
  const plan = habit?.versions.at(-1);
  // A background refresh must never let an open form silently replace a newer edit.
  const [original] = useState(plan);
  const [name, setName] = useState(plan?.name ?? "");
  const [mask, setMask] = useState(plan?.mask ?? everyDay);
  const [confirm, setConfirm] = useState(false);
  if (
    habit?.last ||
    original?.name !== plan?.name ||
    original?.mask !== plan?.mask ||
    original?.from !== plan?.from
  ) {
    return (
      <Modal log={log} close={close} title="تغيّرت العادة">
        <p>أغلق النافذة وراجع السجل المحدّث قبل التعديل.</p>
      </Modal>
    );
  }
  const changed = !plan || name.trim() !== plan.name || mask !== plan.mask;
  return (
    <Modal
      log={log}
      close={close}
      title={confirm ? "حذف العادة" : habit ? "تعديل العادة" : "إضافة عادة"}
    >
      {confirm && habit ? (
        <>
          <p>هل تريد حذف «{plan?.name}»؟</p>
          <p className="explanation">
            يتوقف احتسابها غدًا وتبقى جميع سجلاتها السابقة محفوظة.
          </p>
          <div className="delete-confirm">
            <button disabled={log.busy} onClick={() => setConfirm(false)}>
              إلغاء
            </button>
            <button
              disabled={log.busy}
              className="danger"
              onClick={async () => {
                if (await log.save({ kind: "remove", id: habit.id })) close();
              }}
            >
              تأكيد الحذف
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await log.save(
                habit
                  ? { kind: "edit", id: habit.id, name, mask }
                  : { kind: "create", name, mask },
              )
            )
              close();
          }}
        >
          <label>
            اسم العادة
            <input
              disabled={log.busy}
              dir="auto"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <fieldset disabled={log.busy}>
            <legend>أيام الالتزام</legend>
            <div>
              {dayNames.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={!!(mask & (1 << i))}
                  onClick={() => setMask(mask ^ (1 << i))}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <p className="explanation">
            {!mask
              ? "اختر يومًا واحدًا على الأقل."
              : log.data!.today < firstDay
                ? "يبدأ الاحتساب في 1 يناير 2027."
                : habit
                  ? "يسري تغيير أيام الالتزام من الغد."
                  : "يبدأ الاحتساب اليوم بتوقيت المغرب."}
          </p>
          <button
            type="submit"
            className="primary"
            disabled={!mask || !name.trim() || !changed || log.busy}
          >
            {habit ? "حفظ التعديلات" : "حفظ العادة"}
          </button>
          {habit && (
            <button
              className="remove-habit"
              type="button"
              disabled={log.busy}
              onClick={() => {
                log.clear();
                setConfirm(true);
              }}
            >
              <Trash2 size={16} />
              حذف العادة
            </button>
          )}
        </form>
      )}
    </Modal>
  );
}

export function Calendar({
  habit,
  log,
  close,
  day,
}: {
  habit: Habit;
  log: Log;
  close: () => void;
  day: string;
}) {
  const { today, year } = log.data!;
  const [focus, setFocus] = useState(day);
  const start = focus.slice(0, 8) + "01";
  const length = new Date(
    Date.UTC(year, Number(start.slice(5, 7)), 0),
  ).getUTCDate();
  const end = shift(start, length - 1);
  const month = new Intl.DateTimeFormat("ar-MA", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(start));
  const move = (to: string) => {
    setFocus(to.slice(0, 7) === day.slice(0, 7) ? day : to);
    log.clear();
  };
  return (
    <Modal
      log={log}
      close={close}
      title={"تقويم " + versionAt(habit, focus).name}
    >
      <div className="month-steps">
        <button
          aria-label="الشهر السابق"
          disabled={start === year + "-01-01"}
          onClick={() => move(shift(start, -1))}
        >
          <ChevronRight size={20} />
        </button>
        {month}
        <button
          aria-label="الشهر التالي"
          disabled={end === year + "-12-31"}
          onClick={() => move(shift(end, 1))}
        >
          <ChevronLeft size={20} />
        </button>
      </div>
      <div className="month-grid">
        {dayNames.map((label) => (
          <span key={label}>{label}</span>
        ))}
        {Array.from({ length: weekday(start) }, (_, i) => (
          <i key={i} />
        ))}
        {Array.from({ length }, (_, i) => {
          const date = shift(start, i),
            state = status(habit, date, today);
          return (
            <button
              key={date}
              aria-label={fullDate(date) + "، " + states[state]}
              data-focus={date === focus}
              aria-current={date === today ? "date" : undefined}
              data-state={state}
              disabled={!editable(state) || log.busy}
              aria-pressed={state === "done"}
              onClick={() => {
                setFocus(date);
                void log.save({
                  kind: "mark",
                  id: habit.id,
                  day: date,
                  done: state !== "done",
                });
              }}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className="legend">
        <span>مكتملة</span>
        <span>فائتة</span>
        <span>غير مطلوبة</span>
      </div>
      <p className="explanation">اضغط على يوم لتسجيل الإنجاز أو إلغائه.</p>
      <RatesList values={periods([habit], focus, today)} />
    </Modal>
  );
}
