import type { Forecast } from "../../../shared/annual/model";

const date = new Intl.DateTimeFormat("ar-MA-u-nu-latn", {
  timeZone: "Africa/Casablanca",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const statusText = {
  reached: "تم تحقيق الهدف",
  funded: "ميزانية الشراء متوفرة",
  unavailable: "لا يمكن تقدير الموعد حالياً",
};
function Trend({ value }: { value: number }) {
  const direction = value > 0 ? "closer" : value < 0 ? "later" : "same";
  const rounded = Math.round(Math.abs(value) * 10) / 10;
  const label =
    value > 0 ? "تقدّم الموعد" : value < 0 ? "تأخّر الموعد" : "الموعد ثابت";
  return (
    <div className="a-forecast-trend">
      <bdi dir="ltr" data-trend={direction} aria-label={label}>
        {value > 0 ? "▲" : value < 0 ? "▼" : "—"}{" "}
        {value && rounded === 0 ? "<0.1" : rounded}%
      </bdi>
      مقارنة بالشهر السابق
    </div>
  );
}

export function GoalForecast({ forecast }: { forecast: Forecast | undefined }) {
  if (!forecast) return null;
  const { status, change } = forecast;
  return (
    <section className="a-forecast" aria-live="polite" aria-atomic="true">
      <span>التاريخ المتوقع لتحقيق الهدف</span>
      {status === "projected" && forecast.date ? (
        <time dateTime={forecast.date}>
          {date.format(new Date(forecast.date + "T12:00:00Z"))}
        </time>
      ) : (
        status !== "projected" && <strong>{statusText[status]}</strong>
      )}
      {status === "projected" && change !== undefined && (
        <Trend value={change} />
      )}
    </section>
  );
}
