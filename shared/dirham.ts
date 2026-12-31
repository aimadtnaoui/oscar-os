// Formatting only. Never parse a display string back into an accounting entry.
export function wholeMAD(cents: bigint | string) {
  const value = BigInt(cents);
  return String(value / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}
export function mad(cents: bigint | string) {
  const n = BigInt(cents) / 100n;
  const abs = n < 0n ? -n : n;
  return wholeMAD(cents) + (abs >= 3n && abs <= 10n ? " دراهم" : " درهم");
}
