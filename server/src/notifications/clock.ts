import { shift } from "../../../shared/discipline.js";
import type { Preferences } from "../../../shared/notifications.js";
const formatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Africa/Casablanca",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const stamp = (date: Date) => formatter.format(date).replace(" ", "T");
type Quiet = Preferences["quiet"];
export function release(at: string, q: Quiet) {
  const day = at.slice(0, 10),
    time = at.slice(11);
  if (!q.enabled) return at;
  if (q.start < q.end)
    return time >= q.start && time < q.end ? day + "T" + q.end : at;
  if (time >= q.start) return shift(day, 1) + "T" + q.end;
  return time < q.end ? day + "T" + q.end : at;
}
// Look back fifteen real minutes, including a skipped Moroccan civil hour.
// Repeated wall times share the same durable event key.
export function windowAt(now: Date, quiet: Quiet) {
  const end = stamp(now);
  const recent = new Set<string>();
  for (let i = 0; i <= 15; i++)
    recent.add(stamp(new Date(now.getTime() - i * 60000)));
  const start = stamp(new Date(now.getTime() - 15 * 60000));
  return {
    end,
    today: end.slice(0, 10),
    silent: release(end, quiet) !== end,
    due: (at: string) => {
      const time = release(at, quiet);
      return time <= end && (recent.has(time) || time >= start);
    },
  };
}
