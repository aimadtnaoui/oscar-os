import { useState } from "react";
import type { Goal } from "../../../shared/annual/model";
import { elapsed, type progress } from "../../../shared/annual/progress";
import { annualSeries } from "../../../shared/annual/trajectory";
import { shift } from "../../../shared/discipline";
import { annualPace } from "../../../shared/monthly";
import { PaceChart } from "../monthly/Chart";
import { countLabels, mad, moneyNumber, number, type Context } from "./common";

export function AnnualChart({
  goal,
  score,
  context,
}: {
  goal: Goal;
  score: ReturnType<typeof progress>;
  context: Context;
}) {
  const [day, setDay] = useState<number>();
  // A membership target exists before all groups have submitted their first reading.
  if (score.target <= 0n || (score.percent === null && goal.mode !== "members"))
    return null;
  const series = annualSeries(goal, context.book, context.totals.ledger);
  if (!series) return null;
  const { start, end, points } = series;
  const days = elapsed(start, end) + 1;
  const planFraction = annualPace(goal, context.book) / 100;
  const planDays = Math.round(days * planFraction);
  const money = score.unit === "money";
  const unit = money ? "درهم" : (countLabels[goal.mode] ?? "");
  const actual = (value: string) =>
    money ? mad(value) : number(BigInt(value)) + " " + unit;
  const planned = (n: number) =>
    (money ? mad : moneyNumber)(
      (score.target * (money ? 1n : 100n) * BigInt(n) +
        BigInt(Math.floor(days / 2))) /
        BigInt(days),
    );
  return (
    <div
      className={points.length ? "a-trajectory" : "a-trajectory a-planned-only"}
      onKeyDownCapture={() => setDay(undefined)}
      onClickCapture={(e) => {
        // Use the actual SVG extent so taps stay aligned after resizing the drawer.
        const target = e.target;
        if (!(target instanceof SVGElement)) return;
        if (target.matches("circle,polyline")) {
          setDay(undefined);
          return;
        }
        const line = target
          .closest("svg")
          ?.querySelector("line[stroke-dasharray]");
        if (!line) return;
        const box = line.getBoundingClientRect();
        // The RTL segment only covers elapsed days. Ignore the blank future
        // instead of letting the plot snap the tap to its last actual point.
        if (!box.width || e.clientX < Math.round(box.left)) {
          e.stopPropagation();
          setDay(undefined);
          return;
        }
        const fraction = Math.min(
          1,
          Math.max(0, (box.right - e.clientX) / box.width),
        );
        if (
          points.length &&
          Math.abs(box.bottom - box.height * fraction - e.clientY) > 8
        ) {
          setDay(undefined);
          return;
        }
        e.stopPropagation();
        setDay(Math.max(1, Math.round(fraction * planDays)));
      }}
    >
      <PaceChart
        {...series}
        planFraction={planFraction}
        target={String(score.target)}
        format={actual}
      >
        {day !== undefined && day <= planDays && (
          <output className="a-required">
            المطلوب · <bdi>{shift(start, day - 1)}</bdi> ·{" "}
            <bdi>
              {planned(day)} {money ? "" : unit}
            </bdi>
          </output>
        )}
        <div className="a-line">
          <small>
            <bdi>{start}</bdi>
          </small>
          <small>
            <bdi>{end}</bdi>
          </small>
        </div>
      </PaceChart>
    </div>
  );
}
