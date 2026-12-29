import { useState } from "react";
import { type Book, type Entry } from "../../../shared/annual/model";
import { sum, type Movement } from "../../../shared/annual/money";
import { groupAmounts, report } from "../../../shared/annual/reports";
import { mad } from "./common";

function Distribution({ title, rows }: { title: string; rows: Entry[] }) {
  const total = sum(rows);
  return (
    <div>
      <h3>{title}</h3>
      {total === 0n ? (
        <p>لا حركات خلال الفترة.</p>
      ) : (
        groupAmounts(rows).map(({ name, value }) => (
          <div className="f-share" key={name}>
            <div className="f-line">
              <bdi>{name}</bdi>
              <bdi>{mad(value)}</bdi>
            </div>
            <progress
              aria-label={name}
              value={Number((value * 10000n) / total)}
              max={10000}
            />
          </div>
        ))
      )}
    </div>
  );
}

type Points = ReturnType<typeof report>["points"];
const metrics = { cash: "الرصيد", debt: "الديون", percent: "نسبة الهدف" };
function Trend({ points }: { points: Points }) {
  const [metric, setMetric] = useState<keyof typeof metrics>("cash");
  const [index, setIndex] = useState<number>();
  if (!points.length) return <p>لم تبدأ الفترة بعد.</p>;
  const values = points.map((p) =>
    metric === "percent"
      ? BigInt(Math.round((p.percent ?? 0) * 10))
      : p[metric],
  );
  const max =
    metric === "percent" ? 1000n : values.reduce((a, b) => (a > b ? a : b), 0n);
  const min = values.reduce((a, b) => (a < b ? a : b), 0n);
  const format = (v: bigint) =>
    metric === "percent" ? Number(v) / 10 + "%" : mad(v);
  const x = (i: number) =>
    points.length === 1 ? 300 : (i * 600) / (points.length - 1);
  const y = (v: bigint) =>
    145 - Number((1350n * (v - min)) / (max - min || 1n)) / 10;
  const active = index ?? values.length - 1;
  const path = values
    .map((v, i) => (i ? "H" + x(i) + " V" : "M" + x(i) + " ") + y(v))
    .join(" ");
  const select = (el: SVGSVGElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    setIndex(
      Math.max(
        0,
        Math.min(
          values.length - 1,
          Math.round(
            ((clientX - rect.left) / rect.width) * (values.length - 1),
          ),
        ),
      ),
    );
  };
  return (
    <div className="f-trend">
      <div className="f-line">
        <div className="a-tools">
          {(Object.keys(metrics) as (keyof typeof metrics)[]).map((key) =>
            key === "percent" && points[0]!.percent === null ? null : (
              <button
                key={key}
                aria-pressed={metric === key}
                onClick={() => setMetric(key)}
              >
                {metrics[key]}
              </button>
            ),
          )}
        </div>
        <div>
          <bdi>{points[active]!.key}</bdi> ·{" "}
          <bdi>{format(values[active]!)}</bdi>
        </div>
      </div>
      <div className="f-plot" dir="ltr">
        <div>
          <small>{format(max)}</small>
          <small>{format(min)}</small>
        </div>
        <svg
          viewBox="0 0 600 155"
          preserveAspectRatio="none"
          role="img"
          aria-label={"تطور " + metrics[metric]}
          onPointerMove={(e) => select(e.currentTarget, e.clientX)}
          onPointerDown={(e) => select(e.currentTarget, e.clientX)}
          onPointerLeave={() => setIndex(undefined)}
        >
          {[10, 55, 100, 145].map((h) => (
            <path
              key={h}
              d={"M0 " + h + "H600"}
              stroke="var(--line)"
              strokeDasharray="4 5"
            />
          ))}
          <path d={"M0 " + y(0n) + "H600"} stroke="#73674f" />
          <path
            d={path}
            fill="none"
            stroke="var(--gold)"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={"M" + x(active) + " 10V145"}
            stroke="var(--warm)"
            strokeDasharray="3 3"
          />
          <circle
            cx={x(active)}
            cy={y(values[active]!)}
            r="4"
            fill="var(--gold)"
          />
        </svg>
        <div className="f-axis">
          {points.map(({ key }, i) => (
            <button
              key={key}
              aria-label={key + " · " + format(values[i]!)}
              onFocus={() => setIndex(i)}
              onClick={() => setIndex(i)}
            >
              {i % Math.ceil(points.length / 7) === 0 || i === points.length - 1
                ? key.slice(-2)
                : ""}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
export function Reports({
  book,
  ledger,
  target,
}: {
  book: Book;
  ledger: Movement[];
  target: bigint;
}) {
  const year = String(book.year);
  const [period, setPeriod] = useState(
    book.today.startsWith(year) ? book.today.slice(0, 7) : year,
  );
  const r = report(ledger, period, target, book.today);
  return (
    <>
      <div className="f-line f-period">
        <h2>حركة الأموال</h2>
        <select
          aria-label="فترة التقرير"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        >
          <option value={year}>السنة كاملة · {year}</option>
          {Array.from({ length: 12 }, (_, i) => {
            const month = year + "-" + String(i + 1).padStart(2, "0");
            return (
              <option key={month} value={month}>
                {new Date(month + "-01T12:00Z").toLocaleString("ar-MA", {
                  month: "long",
                  timeZone: "Africa/Casablanca",
                })}{" "}
                · {year}
              </option>
            );
          })}
        </select>
      </div>
      <div className="f-stats">
        {(
          [
            ["الوارد", r.incoming],
            ["الصادر", r.outgoing],
            ["صافي الحركة", r.incoming - r.outgoing],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <small>{name}</small>
            <bdi>{mad(value)}</bdi>
          </div>
        ))}
      </div>
      {ledger.some((m) => m.entry.kind === "loan" && !m.entry.day) && (
        <p className="a-muted">
          يوجد اقتراض بلا تاريخ. يظهر في إجمالي السنة فقط، وتتعذّر معرفة الأرصدة
          السابقة بدقة.
        </p>
      )}
      {(r.points.length > 0 || period > book.today) && (
        <Trend key={period} points={r.points} />
      )}
      <div className="f-pair">
        <div>
          <h2>المبالغ الواردة</h2>
          <div className="f-line">
            الدخل المكتسب<bdi>{mad(sum(r.earned))}</bdi>
          </div>
          <div className="f-line">
            الهدايا<bdi>{mad(sum(r.gifts))}</bdi>
          </div>
          <div className="f-line">
            بيع الممتلكات<bdi>{mad(r.sales)}</bdi>
          </div>
          <div className="f-line">
            الاقتراض<bdi>{mad(r.loans)}</bdi>
          </div>
          <Distribution title="توزيع الدخل المكتسب" rows={r.earned} />
          {!!r.gifts.length && (
            <Distribution title="مصادر الهدايا" rows={r.gifts} />
          )}
        </div>
        <div>
          <h2>المبالغ الصادرة</h2>
          <div className="f-line">
            المصاريف<bdi>{mad(sum(r.expenses))}</bdi>
          </div>
          <div className="f-line">
            تسديد الديون<bdi>{mad(r.repaid)}</bdi>
          </div>
          <Distribution title="تصنيفات المصاريف" rows={r.expenses} />
        </div>
      </div>
    </>
  );
}
