import { ArrowLeft } from "lucide-react";
import { periods, type Journal } from "../../../shared/discipline";

type Rates = ReturnType<typeof periods>;
const labels = { day: "اليوم", week: "الأسبوع", month: "الشهر", year: "السنة" };
const percent = ({ percent }: Rates["day"]) =>
  percent === null ? "—" : percent + "%";
export function RatesList({
  values,
  daily,
}: {
  values: Rates;
  daily?: string;
}) {
  return (
    <div className="ratios">
      {(["day", "week", "month", "year"] as const).map((key) => {
        const score = values[key];
        return (
          (daily || key !== "day") && (
            <div key={key}>
              <span>{key === "day" ? daily : labels[key]}</span>
              <bdi dir="ltr">{percent(score)}</bdi>
              <small dir="ltr">
                {score.done} / {score.total}
              </small>
              <svg viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden>
                <rect width="100" height="2" fill="#343532" />
                <rect
                  width={score.percent ?? 0}
                  height="2"
                  fill="currentColor"
                />
              </svg>
            </div>
          )
        );
      })}
    </div>
  );
}

export function Dial({ score }: { score: Rates["day"] }) {
  return (
    <div className="completion">
      <svg viewBox="0 0 200 200" aria-hidden fill="none">
        {Array.from({ length: 60 }, (_, i) => (
          <path
            key={i}
            transform={"rotate(" + i * 6 + " 100 100)"}
            d={i % 5 ? "M100 2v4" : "M100 1v9"}
            stroke={i % 5 ? "#494842" : "#ad9464"}
            strokeWidth={i % 5 ? 1 : 1.4}
          />
        ))}
        <circle cx="100" cy="100" r="81" stroke="#2d2d29" strokeWidth="5" />
        <circle
          cx="100"
          cy="100"
          r="81"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap={score.done ? "round" : "butt"}
          transform="rotate(-90 100 100)"
          pathLength="100"
          strokeDasharray={(score.percent ?? 0) + " 100"}
        />
      </svg>
      <div>
        <bdi dir="ltr">{percent(score)}</bdi>
        <span>
          {score.total ? (
            <>
              {score.done} من {score.total} مكتملة
            </>
          ) : (
            "لا التزامات"
          )}
        </span>
      </div>
    </div>
  );
}

export function Overview({ data, day }: { data: Journal; day: string }) {
  const values = periods(data.habits, day, data.today);
  return (
    <section className="discipline-overview">
      <a href="#discipline">
        الانضباط اليومي <ArrowLeft size={18} />
      </a>
      <RatesList
        values={values}
        daily={
          day === data.today
            ? "اليوم"
            : day.slice(5).split("-").reverse().join("/")
        }
      />
    </section>
  );
}
