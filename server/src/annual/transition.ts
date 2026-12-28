import {
  byDay,
  requireRule as check,
  type Entry,
} from "../../../shared/annual/model.js";
import { balance, payslips } from "../../../shared/annual/money.js";

// Project one year boundary from effective entries, never persist a snapshot.
// A later payment keeps its own cash date and references the original UUID.
export function nextYear(previous: Entry[], year: number, local: Entry[]) {
  const { cash, loans } = balance(previous);
  const slips = payslips(previous, year - 1);
  const start = year + "-01-01";
  const opening = local.find((e) => e.kind === "opening");
  const carried: Entry[] = [
    {
      id: opening?.id ?? "opening",
      kind: "opening",
      day: start,
      amount: String(cash),
      carriedFrom: year - 1,
    },
  ];
  for (const row of previous) {
    if (row.kind !== "staff" && !loans.get(row.id)) continue;
    const record = { ...row };
    delete record.goal;
    const carriedFrom = row.carriedFrom ?? year - 1;
    if (row.kind !== "staff") {
      carried.push({
        ...record,
        kind: "legacy",
        amount: String(loans.get(row.id)),
        carriedFrom,
      });
      continue;
    }
    const arrears = slips
      .filter((s) => s.staff.id === row.id && s.left > 0n)
      .map((s) => ({
        month: s.month,
        due: s.due,
        total: String(s.total),
        paid: String(s.paid),
        advance: String(s.advance),
      }));
    if (row.end && row.end < start && !arrears.length) continue;
    const wage =
      previous
        .filter((e) => e.kind === "wage" && e.ref === row.id)
        .sort(byDay)
        .at(-1) ?? row;
    carried.push({
      ...record,
      amount: wage.amount,
      due: wage.due,
      carriedFrom,
      arrears,
    });
  }
  // Older releases allowed one manual opening. Keep its history, never add
  // its amount on top of the computed closing balance.
  return [...carried, ...local.filter((e) => e.kind !== "opening")];
}

export function checkTeamRemoval(
  entries: Entry[],
  goal: string,
  today: string,
  latest: Entry[],
  year: number,
) {
  const staff = entries.filter((e) => e.kind === "staff" && e.goal === goal);
  check(
    staff.every((e) => e.end && e.end < today),
    "يوجد عقد لم ينتهِ بعد. لا يمكن حذف هدف التوظيف. يمكنك إلغاء تثبيته من لوحة القيادة.",
  );
  const ids = new Set(staff.map((e) => e.id));
  check(
    staff.every((e) => e.end! <= year + "-12-31") &&
      !payslips(latest, year).some((s) => ids.has(s.staff.id) && s.left > 0n),
    "سدّد مستحقات الموظفين قبل حذف هدف التوظيف.",
  );
}
