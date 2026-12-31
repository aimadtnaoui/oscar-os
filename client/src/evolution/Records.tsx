import { useState } from "react";
import { Trophy } from "lucide-react";
import type { Award } from "../../../shared/annual/milestones";
import { replay } from "../history/request";
import { mad, number, units } from "../annual/common";

type Year = {
  year: number;
  awards: Award[];
  best: {
    title: string;
    date: string;
    value: string;
    unit: "mad" | "count" | "percent";
  }[];
};
export function Records({ year }: { year: number }) {
  const [years, set] = useState<Year[]>(),
    [error, fail] = useState(false);
  const [all, compare] = useState(false);
  const visible = years?.filter((y) => all || y.year === year);
  return (
    <details
      className="ev-records"
      onToggle={(e) => {
        if (!e.currentTarget.open) return;
        fail(false);
        void replay<Year[]>("evolution/records", {})
          .then(set)
          .catch(() => fail(true));
      }}
    >
      <summary>
        <Trophy size={17} /> الأرقام القياسية الشخصية
      </summary>
      <label>
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => compare(e.target.checked)}
        />{" "}
        المقارنة عبر السنوات
      </label>
      {error ? (
        <p>تعذّر تحميل الأرقام القياسية.</p>
      ) : !visible ? (
        <p>جارٍ التحميل…</p>
      ) : !visible.some((y) => y.best.length || y.awards.length) ? (
        <p>لا توجد نتائج موثقة بعد.</p>
      ) : (
        visible.map((y) => (
          <section key={y.year}>
            <h3>{y.year}</h3>
            {y.best.map((r) => (
              <div key={r.title}>
                <span>{r.title}</span>
                <bdi>
                  {r.unit === "mad"
                    ? mad(r.value)
                    : r.unit === "percent"
                      ? units(r.value) + "%"
                      : number(BigInt(r.value))}
                </bdi>
                <small>{r.date}</small>
              </div>
            ))}
            {y.awards.map((e) => (
              <div key={e.key}>
                <span>
                  {e.kind === "pay"
                    ? "سداد جميع الديون"
                    : e.kind === "growth"
                      ? "مستوى العضويات"
                      : "مستوى الرصيد"}
                </span>
                <bdi>
                  {e.kind === "pay"
                    ? mad(e.value)
                    : e.level.toLocaleString("de-DE")}
                </bdi>
                <small>{e.day}</small>
              </div>
            ))}
          </section>
        ))
      )}
    </details>
  );
}
