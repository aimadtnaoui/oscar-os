import { monthEnd, type MonthlyGoal } from "../../../shared/monthly";
import { moneyNumber } from "../annual/common";

// Render only observations through today. Both curves start at zero, including
// a negative range if dated outflows exceed inflows.
export function Chart({
  month,
  g,
  values,
}: {
  month: string;
  g: MonthlyGoal;
  values: string[];
}) {
  const days = Number(monthEnd(month).slice(-2)),
    target = Number(g.target);
  const numbers = [0, ...values.map(Number)];
  const min = Math.min(...numbers),
    max = Math.max(target, ...numbers);
  const x = (i: number) => 326 - (312 * i) / days,
    y = (n: number) => 126 - (116 * (n - min)) / (max - min);
  const expected = (day: number) =>
    moneyNumber(
      (BigInt(g.target) * BigInt(day) + BigInt(Math.floor(days / 2))) /
        BigInt(days),
    );
  const last = values.length;
  return (
    <figure className="mp-chart">
      <figcaption>
        <span>الإنجاز الفعلي</span>
        <span>المسار المطلوب</span>
      </figcaption>
      <svg
        viewBox="0 0 340 140"
        role="img"
        aria-label="مسار الإنجاز التراكمي مقابل المستهدف بالتساوي على أيام الشهر"
      >
        {[0, 0.5, 1].map((f) => (
          <line
            key={f}
            x1="14"
            x2="326"
            y1={y(target * f)}
            y2={y(target * f)}
            stroke="var(--line)"
          />
        ))}
        <line
          x1={x(0)}
          y1={y(0)}
          x2={x(days)}
          y2={y(target)}
          stroke="var(--muted)"
          strokeDasharray="5 5"
          strokeWidth="1.5"
        />
        {last > 0 && (
          <>
            <polyline
              points={numbers.map((n, i) => x(i) + "," + y(n)).join(" ")}
              fill="none"
              stroke="var(--gold)"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <circle
              cx={x(last)}
              cy={y(numbers[last]!)}
              r="4"
              fill="var(--gold)"
            />
          </>
        )}
      </svg>
      <div className="a-line">
        <small>بداية الشهر</small>
        <small>
          {days} · {moneyNumber(g.target)} {g.unit}
        </small>
      </div>
      {last > 0 ? (
        <details>
          <summary>
            المطلوب حتى يوم {last} · {expected(last)} {g.unit}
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
                  <td>{i + 1}</td>
                  <td>
                    <bdi>{moneyNumber(v)}</bdi>
                  </td>
                  <td>{expected(i + 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : (
        <p>يبدأ تسجيل الإنجاز مع بداية الشهر.</p>
      )}
    </figure>
  );
}
