import { useState, type ReactNode } from "react";
import { elapsed } from "../../../shared/annual/progress";
import {
  monthEnd,
  pace,
  type MonthlyScore,
  type MonthlyGoal,
} from "../../../shared/monthly";
import { moneyNumber, mad } from "../annual/common";

type Observed = { day: string; value: string };
type Props = {
  start: string;
  end: string;
  points: Observed[];
  target: string;
  format: (value: string) => string;
  monthly?: boolean;
  planFraction?: number;
  children?: ReactNode;
};

// Convert to floating point for SVG coordinates only. The readout always
// uses the original fixed-point value and an observation's actual date.
export function PaceChart({
  start,
  end,
  points,
  target,
  format,
  monthly = false,
  planFraction = 1,
  children,
}: Props) {
  const [selected, select] = useState<string>();
  const days = elapsed(start, end) + 1;
  const goal = Number(target),
    values = points.map((p) => Number(p.value));
  const min = Math.min(0, ...values),
    max = Math.max(goal, ...values);
  const x = (n: number) => 326 - (312 * n) / days;
  const y = (v: number) => 126 - (116 * (v - min)) / (max - min);
  const coords = points.map((p, i) => ({
    x: x(elapsed(start, p.day) + 1),
    y: y(values[i]!),
  }));
  // Only the monthly flow starts at zero. An annual balance may open
  // above or below zero, and group readings have no implicit baseline.
  const line = coords.map((p) => p.x + "," + p.y);
  if (monthly) line.unshift(x(0) + "," + y(0));
  const index = points.findIndex((p) => p.day === selected);
  const current = index < 0 ? points.length - 1 : index;
  const marker = coords[current];
  const read = (p: Observed) => p.day + " · " + format(p.value);
  const name = "الإنجاز الفعلي مقابل المسار المطلوب";
  return (
    <figure className="mp-chart">
      <figcaption>
        <span>الإنجاز الفعلي</span>
        <span>المسار المطلوب</span>
      </figcaption>
      <div
        className="mp-plot"
        role={marker ? "slider" : "img"}
        aria-label={name}
        tabIndex={marker ? 0 : undefined}
        aria-valuemin={marker ? 1 : undefined}
        aria-valuemax={marker ? points.length : undefined}
        aria-valuenow={marker ? current + 1 : undefined}
        aria-valuetext={marker ? read(points[current]!) : undefined}
        onKeyDown={(e) => {
          if (!marker) return;
          const keys: Record<string, number> = {
            ArrowLeft: current + 1,
            ArrowUp: current + 1,
            ArrowRight: current - 1,
            ArrowDown: current - 1,
            Home: 0,
            End: points.length - 1,
            Enter: current,
            " ": current,
          };
          if (e.key === "Escape") {
            select(undefined);
            return;
          }
          if (!Object.hasOwn(keys, e.key)) return;
          e.preventDefault();
          select(
            points[Math.min(points.length - 1, Math.max(0, keys[e.key]!))]!.day,
          );
        }}
        onClick={(e) => {
          if (!marker) return;
          const box = e.currentTarget.getBoundingClientRect();
          const at = (340 * (e.clientX - box.left)) / box.width;
          if (planFraction < 1 && at < x(days * planFraction) - 1) return;
          let nearest = 0;
          for (let i = 1; i < coords.length; i++)
            if (Math.abs(coords[i]!.x - at) < Math.abs(coords[nearest]!.x - at))
              nearest = i;
          select(points[nearest]!.day);
        }}
      >
        <svg viewBox="0 0 340 140" aria-hidden="true">
          {[0, 0.5, 1].map((f) => (
            <line
              key={f}
              x1="14"
              x2="326"
              y1={y(goal * f)}
              y2={y(goal * f)}
              stroke="var(--line)"
            />
          ))}
          {planFraction > 0 && (
            <line
              x1={x(0)}
              y1={y(0)}
              x2={x(days * planFraction)}
              y2={y(goal * planFraction)}
              stroke="var(--muted)"
              strokeDasharray="5 5"
              strokeWidth="1.5"
            />
          )}
          {marker && (
            <>
              <polyline
                points={line.join(" ")}
                fill="none"
                stroke="var(--gold)"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
              {points.length <= 40 &&
                coords.map((p, i) => (
                  <circle
                    key={points[i]!.day}
                    cx={p.x}
                    cy={p.y}
                    r="2"
                    fill="var(--gold)"
                  />
                ))}
              <circle cx={marker.x} cy={marker.y} r="4" fill="var(--gold)" />
            </>
          )}
        </svg>
        {index >= 0 && (
          <output dir="rtl">
            <bdi>{points[index]!.day}</bdi> ·{" "}
            <bdi>{format(points[index]!.value)}</bdi>
          </output>
        )}
      </div>
      {children ?? (
        <div className="a-line">
          <small>
            <bdi>{start}</bdi>
          </small>
          <small>
            <bdi>{end}</bdi>
          </small>
        </div>
      )}
    </figure>
  );
}

export function Chart({
  month,
  g,
  score,
  today,
}: {
  month: string;
  g: MonthlyGoal;
  score: MonthlyScore;
  today: string;
}) {
  const end = monthEnd(month),
    days = Number(end.slice(-2));
  const { values } = score;
  const display =
    g.unit === "درهم"
      ? mad
      : (v: string | bigint) => moneyNumber(v) + " " + g.unit;
  const fraction = pace(month + "-01", end, today) / 100;
  const expected = (day: number) =>
    display(
      (BigInt(g.target) * BigInt(day) + BigInt(Math.floor(days / 2))) /
        BigInt(days),
    );
  const last = Math.round(days * fraction);
  const points = values.map((value, i) => ({
    day: month + "-" + String(score.days?.[i] ?? i + 1).padStart(2, "0"),
    value,
  }));
  return (
    <PaceChart
      monthly={g.source !== "growth" && g.source !== "discipline"}
      planFraction={fraction}
      start={month + "-01"}
      end={end}
      points={points}
      target={g.target}
      format={display}
    >
      <div className="a-line">
        <small>بداية الشهر</small>
        <small>
          {days} · {display(g.target)}
        </small>
      </div>
      {last > 0 ? (
        <details>
          <summary>
            المطلوب حتى يوم {last} · {expected(last)}
          </summary>
          <table>
            <thead>
              <tr>
                <th>اليوم</th>
                <th>الفعلي</th>
                <th>المطلوب</th>
              </tr>
            </thead>
            <tbody>
              {values.map((v, i) => (
                <tr key={i}>
                  <td>{score.days?.[i] ?? i + 1}</td>
                  <td>
                    <bdi>{display(v)}</bdi>
                  </td>
                  <td>{expected(score.days?.[i] ?? i + 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : (
        <p>
          {score.unknown
            ? "بانتظار بيانات موثقة."
            : "يبدأ تسجيل الإنجاز مع بداية الشهر."}
        </p>
      )}
    </PaceChart>
  );
}
