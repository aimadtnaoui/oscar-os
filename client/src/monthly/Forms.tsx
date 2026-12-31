import { useState, type FormEvent } from "react";
import { Rule, toUnits, type Goal } from "../../../shared/annual/model";
import {
  sources,
  sourceUnit,
  firstMonth,
  lastMonth,
  monthEnd,
  type MonthlyFrame,
  type MonthlyGoal,
  type Core,
  type MonthlyChange,
  type Log,
} from "../../../shared/monthly";
import { mad, units } from "../annual/common";
import { useHold } from "../history/controls";

export type Save = (change: MonthlyChange, month?: string) => Promise<void>;
type Props = { data: MonthlyFrame; save: Save };
function numberField(raw: string) {
  const value = toUnits(raw);
  if (value === "0") throw new Rule("أدخل قيمة أكبر من صفر.");
  return value;
}
function useForm() {
  useHold(true);
  const [error, set] = useState("");
  function submit(action: (get: (name: string) => string) => void) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      set("");
      try {
        action((name) => String(fields.get(name) ?? "").trim());
      } catch (err) {
        set(err instanceof Rule ? err.message : "راجع القيم المدخلة.");
      }
    };
  }
  return { submit, error: error && <p role="alert">{error}</p> };
}
export function GoalForm({ data, save, g }: { g?: MonthlyGoal } & Props) {
  const [source, set] = useState(g?.source ?? "manual");
  const [month, choose] = useState(data.month);
  const [link, connect] = useState(g?.annual ?? "");
  const { submit, error } = useForm();
  const fixed = source === "check" || source === "clean";
  const manual = source === "manual";
  const suggested: Partial<Record<Goal["mode"], MonthlyGoal["source"]>> = {
    income: "net",
    debt: "pay",
    clean: "clean",
    members: "growth",
    care: "hair",
    support: "aid",
  };
  return (
    <form
      className="mp-form"
      onSubmit={submit((get) => {
        const title = get("title");
        const unit = manual ? get("unit") : sourceUnit(source);
        if (!title || !unit) throw new Rule("أدخل اسم الهدف والوحدة.");
        void save(
          {
            action: "save",
            goal: {
              id: g?.id ?? crypto.randomUUID(),
              title,
              source,
              unit,
              target: fixed ? "100" : numberField(get("target")),
              annual: link || null,
              note: get("note"),
              reminder: get("reminder") || undefined,
            },
          },
          month,
        );
      })}
    >
      <label>
        اسم الهدف الشهري
        <input required name="title" maxLength={120} defaultValue={g?.title} />
      </label>
      <label>
        الشهر والسنة
        <input
          type="month"
          value={month}
          min={firstMonth}
          max={lastMonth(data.today)}
          required
          disabled={!!g}
          onChange={(e) => {
            choose(e.target.value);
            connect("");
          }}
        />
      </label>
      <label>
        الارتباط السنوي
        <select
          name="annual"
          value={link}
          onChange={(e) => {
            const id = e.target.value;
            connect(id);
            const chosen = data.links.find((l) => l.id === id);
            if (chosen && !g?.logs.length)
              set(suggested[chosen.mode] ?? "check");
          }}
        >
          <option value="">هدف مستقل</option>
          {g?.annual && !data.links.some((l) => l.id === g.annual) && (
            <option value={g.annual}>هدف سابق غير متاح</option>
          )}
          {month.slice(0, 4) === data.month.slice(0, 4) &&
            data.links.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
        </select>
      </label>
      {month.slice(0, 4) !== data.month.slice(0, 4) && (
        <small>افتح شهر السنة الأخرى لربط أهدافها السنوية.</small>
      )}
      <label>
        طريقة التتبع ومصدر الإنجاز
        <select
          disabled={!!g?.logs.length}
          value={source}
          onChange={(e) => set(e.target.value as typeof source)}
        >
          {Object.entries(sources).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
      <small>
        الربط للتنظيم فقط. لا يضيف الإنجاز الشهري حركة مالية أو قراءة جديدة.
        {source === "net" &&
          " يشمل الصافي الاقتراض والتسديد المؤرخ دون الرصيد الافتتاحي."}
      </small>
      {!fixed && (
        <div className="mp-pair" key={source}>
          <label>
            {source === "ceiling" ? "سقف المصاريف" : "المستهدف"}
            <input
              required
              name="target"
              inputMode="decimal"
              defaultValue={
                g?.source === source
                  ? units(g.target)
                  : source === "hair"
                    ? "1"
                    : ""
              }
            />
          </label>
          <label>
            الوحدة
            <input
              name="unit"
              required
              maxLength={24}
              readOnly={!manual || !!g?.logs.length}
              defaultValue={
                manual && g?.source === "manual" ? g.unit : sourceUnit(source)
              }
            />
          </label>
        </div>
      )}
      <label>
        ملاحظة اختيارية
        <input name="note" maxLength={300} defaultValue={g?.note} />
      </label>
      <label>
        تذكير اختياري بتوقيت المغرب
        <input
          type="datetime-local"
          name="reminder"
          min={month + "-01T00:00"}
          max={month ? monthEnd(month) + "T23:59" : undefined}
          defaultValue={g?.reminder}
        />
      </label>
      {error}
      <button className="primary">حفظ الهدف</button>
    </form>
  );
}
export function LogForm({
  data,
  g,
  item,
  save,
}: { g: MonthlyGoal; item?: Log | undefined } & Props) {
  const { submit, error } = useForm();
  const end = monthEnd(data.month),
    max = data.today < end ? data.today : end;
  return (
    <form
      className="mp-form"
      onSubmit={submit(
        (get) =>
          void save({
            action: "log",
            id: g.id,
            item: {
              id: item?.id ?? crypto.randomUUID(),
              day: get("day"),
              value: g.source === "check" ? "100" : numberField(get("value")),
              note: get("note"),
            },
          }),
      )}
    >
      <label>
        تاريخ الإنجاز
        <input
          type="date"
          name="day"
          min={data.month + "-01"}
          max={max}
          required
          defaultValue={item?.day ?? (max === data.today ? max : "")}
        />
      </label>
      {g.source !== "check" && (
        <label>
          الإنجاز ({g.unit})
          <input
            name="value"
            required
            inputMode="decimal"
            defaultValue={item ? units(item.value) : ""}
          />
        </label>
      )}
      <label>
        ملاحظة اختيارية
        <input name="note" maxLength={300} defaultValue={item?.note} />
      </label>
      {error}
      <button className="primary">حفظ الإنجاز</button>
    </form>
  );
}
const questions = {
  achievements: "الإنجازات الشخصية",
  reasons: "أسباب عدم تحقيق الأهداف",
  lessons: "الدروس المستفادة",
  improvements: "تحسينات الشهر المقبل",
};
export function ReviewForm({ data, save }: Props) {
  const {
    plan: { review },
    completed,
    series,
  } = data;
  const goals = [...data.core, ...data.plan.goals];
  const { submit } = useForm();
  return (
    <form
      className="mp-form"
      onSubmit={submit(
        (get) =>
          void save({
            action: "review",
            review: {
              achievements: get("achievements"),
              reasons: get("reasons"),
              lessons: get("lessons"),
              improvements: get("improvements"),
              complete: !!get("complete"),
            },
          }),
      )}
    >
      <div className="mp-stats">
        {Object.entries({
          المحددة: goals.length,
          المحققة: completed,
          "نسبة الإنجاز": Math.round((completed * 100) / goals.length) + "%",
          "الدين المتبقي": mad(data.debt),
          "غير المكتملة": goals.length - completed,
          "الدخل المكتسب": mad(data.earned),
          المصاريف: mad(data.expenses),
          الانضباط: data.discipline === null ? "—" : data.discipline + "%",
        }).map(([key, v]) => (
          <div key={key}>
            <small>{key}</small>
            <bdi>{v}</bdi>
          </div>
        ))}
      </div>
      <section className="mp-summary">
        {data.core.map((g) => {
          const score = series[g.id]!;
          const format = (n: string | bigint) =>
            g.source === "growth" ? units(n) + " عضو" : mad(n);
          const delta = BigInt(score.value) - BigInt(g.target);
          const next = data.nextTargets?.[g.source as Core];
          return (
            <div key={g.id}>
              <strong>{g.title}</strong>
              <p>
                المستهدف {format(g.target)} · الفعلي{" "}
                {score.unknown ? "—" : format(score.value)}
              </p>
              {!score.unknown && (
                <p>
                  {delta < 0n ? "العجز " : "الفائض "}
                  {format(delta < 0n ? -delta : delta)}
                </p>
              )}
              {next && <small>الشهر المقبل · {format(next.adjusted)}</small>}
            </div>
          );
        })}
        {data.awards
          .filter((a) => a.day.startsWith(data.month))
          .map((a) => (
            <p key={a.key}>
              {a.day} ·{" "}
              {a.kind === "pay"
                ? "تسديد الديون"
                : a.kind === "growth"
                  ? a.level + " عضو"
                  : mad(BigInt(a.level) * 100n)}
            </p>
          ))}
        {!!data.records.length && (
          <small>الأرقام القياسية · {data.records.join(" · ")}</small>
        )}
      </section>
      {goals.length > completed && (
        <div>
          <strong>الأهداف غير المحققة</strong>
          {goals
            .filter((g) => !series[g.id]!.done)
            .map((g) => (
              <p key={g.id}>
                {g.title} ·{" "}
                {series[g.id]!.unknown ? "—" : series[g.id]!.percent + "%"}
              </p>
            ))}
        </div>
      )}
      {(Object.keys(questions) as (keyof typeof questions)[]).map((key) => (
        <label key={key}>
          {questions[key]}
          <textarea
            name={key}
            rows={3}
            maxLength={4000}
            defaultValue={review?.[key]}
          />
        </label>
      ))}
      <label className="mp-check">
        <input
          type="checkbox"
          name="complete"
          defaultChecked={review?.complete}
        />
        اكتملت المراجعة
      </label>
      <button className="primary">حفظ المراجعة</button>
    </form>
  );
}
