import { useEffect, useState } from "react";
import { localTime } from "./time";
import type { Settings } from "../../shared/workspace";

export function Dial({
  settings,
  showCity = true,
}: {
  settings?: Settings;
  showCity?: boolean;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(timer);
  }, []);
  const { time, date } = localTime(
    now,
    settings?.timeZone,
    settings?.hourCycle,
  );
  const city =
    !settings || settings.timeZone === "Africa/Casablanca"
      ? "الدار البيضاء"
      : settings.timeZone.split("/").at(-1)?.replaceAll("_", " ");
  return (
    <div className="clock">
      <time dir="ltr">{time}</time>
      <div className="calendar">
        {showCity && (
          <>
            <bdi>{city}</bdi>
            <i />
          </>
        )}
        {date}
      </div>
    </div>
  );
}
