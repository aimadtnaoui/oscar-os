const timeZone = "Africa/Casablanca";
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const calendar = new Intl.DateTimeFormat("ar-MA-u-ca-gregory-nu-latn", {
  timeZone,
  dateStyle: "full",
});

export function localTime(now: Date) {
  const time = clock.format(now);
  const hour = Number(time.slice(0, 2));
  return {
    time,
    date: calendar.format(now),
    morning: hour >= 5 && hour < 12,
    daytime: hour >= 6 && hour < 18,
  };
}
