import { useState, type FormEvent } from "react";
import { Rule, toUnits } from "../../../shared/annual/model";
import {
  sources,
  monthEnd,
  type MonthlyFrame,
  type MonthlyGoal,
  type MonthlyChange,
  type Log,
} from "../../../shared/monthly";
import { mad, units } from "../annual/common";
import { useHold } from "../history/controls";

export type Save = (change: MonthlyChange) => Promise<void>;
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
  const { submit, error } = useForm();
  return (
    <form
      className="mp-form"
      onSubmit={submit((get) => {
        const title = get("title");
        const unit =
          source === "manual"
            ? get("unit")
            : source === "habits"
              ? "مرة"
              : "درهم";
        if (!title || !unit) throw new Rule("أدخل اسم الهدف والوحدة.");
        void save({
          action: "save",
          goal: {
            id: g?.id ?? crypto.randomUUID(),
            title,
            source,
            unit,
            target: numberField(get("target")),
            annual: get("annual") || null,
          },
        });
      })}
    >
      <label>
        اسم الهدف الشهري
        <input name="title" required maxLength={120} defaultValue={g?.title} />
      </label>
      <label>
        الارتباط السنوي
        <select name="annual" defaultValue={g?.annual ?? ""}>
          <option value="">هدف مستقل</option>
          {g?.annual && !data.links.some((l) => l.id === g.annual) && (
            <option value={g.annual}>هدف سابق غير متاح</option>
          )}
          {data.links.map((l) => (
            <option value={l.id} key={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        مصدر الإنجاز
        <select
          value={source}
          onChange={(e) => set(e.target.value as typeof source)}
          disabled={!!g?.logs.length}
        >
          {Object.entries(sources).map(([id, label]) => (
            <option value={id} key={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <small>
        الربط للتنظيم. يُحسب التقدم من المصدر المحدد للشهر كله، ولا يغيّر الهدف
        السنوي.
        {source === "net" &&
          " يشمل الصافي القروض والتسديدات المؤرخة ويستثني الرصيد السابق والتخصيصات."}
      </small>
      <div className="mp-pair">
        <label>
          المستهدف
          <input
            name="target"
            inputMode="decimal"
            required
            defaultValue={g ? units(g.target) : ""}
          />
        </label>
        <label>
          الوحدة
          <input
            key={source}
            name="unit"
            required
            maxLength={24}
            readOnly={source !== "manual" || !!g?.logs.length}
            defaultValue={
              source === "manual"
                ? g?.source === "manual"
                  ? g.unit
                  : "مرة"
                : source === "habits"
                  ? "مرة"
                  : "درهم"
            }
          />
        </label>
      </div>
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
              value: numberField(get("value")),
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
          defaultValue={item?.day ?? max}
        />
      </label>
      <label>
        الإنجاز ({g.unit})
        <input
          name="value"
          required
          inputMode="decimal"
          defaultValue={item ? units(item.value) : ""}
        />
      </label>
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
    plan: { goals, review },
    completed,
    series,
  } = data;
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
      {goals.length > completed && (
        <div>
          <strong>الأهداف غير المحققة</strong>
          {goals
            .filter((g) => series[g.id]!.percent < 100)
            .map((g) => (
              <p key={g.id}>
                {g.title} · {series[g.id]!.percent}%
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
