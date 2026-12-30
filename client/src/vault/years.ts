// The shelf is a view. Rolling over the calendar never writes a record.
export function libraryYears(today: string, recorded: number[]) {
  const last = +today.slice(0, 4) + Number(today.slice(5, 7) === "12");
  const years = new Set(recorded);
  for (let y = 2024; y <= last; y++) years.add(y);
  return [...years].sort((a, b) => b - a);
}
