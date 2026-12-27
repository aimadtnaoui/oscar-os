export function localTime(
  now: Date,
  timeZone = "Africa/Casablanca",
  hourCycle: 12 | 24 = 24,
) {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: hourCycle === 12 ? "h12" : "h23",
  }).format(now);
  const date = new Intl.DateTimeFormat("ar-MA-u-ca-gregory-nu-latn", {
    timeZone,
    dateStyle: "full",
  }).format(now);
  return { time, date };
}
