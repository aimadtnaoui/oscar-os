// Compare local calendar dates, not elapsed hours across Moroccan clock changes.
export function yearPosition(now: Date, timeZone: string, year: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const field = (key: string) =>
    Number(parts.find((part) => part.type === key)?.value);
  const date = Date.UTC(field("year"), field("month") - 1, field("day"));
  const start = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
  return {
    days,
    elapsed: Math.max(0, Math.min(days, (date - start) / 86400000)),
    currentMonth: field("year") === year ? field("month") - 1 : null,
  };
}
