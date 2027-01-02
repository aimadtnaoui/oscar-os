import {
  amount,
  cashKinds,
  byDay,
  requireRule as check,
  type Entry,
  type Kind,
} from "./model.js";

export { outflows, cashKinds } from "./model.js";
export const ledgerKinds: Kind[] = [
  ...cashKinds,
  "legacy",
  "reserve",
  "release",
  "commitment",
];
export const sum = (rows: Entry[]) => rows.reduce((s, e) => s + amount(e), 0n);
export type Movement = {
  entry: Entry;
  cash: bigint;
  debt: bigint;
  delta: bigint;
};
export function balance(rows: Entry[]) {
  const ledger: Movement[] = [];
  const reserved = new Map<string, bigint>();
  const loans = new Map<string, bigint>();
  const purchases = new Set<string>();
  let earned = 0n,
    spent = 0n,
    cash = 0n,
    debt = 0n,
    repaid = 0n,
    assigned = 0n;
  const ordered = rows.filter((e) => ledgerKinds.includes(e.kind)).sort(byDay);
  for (const e of ordered) {
    const before = cash;
    const n = amount(e),
      key = e.goal ?? "",
      held = reserved.get(key) ?? 0n;
    switch (e.kind) {
      case "earned":
        earned += n;
        cash += n;
        break;
      case "gift":
      case "opening":
      case "sale":
        cash += n;
        break;
      case "legacy":
      case "loan":
        if (e.kind === "loan") cash += n;
        loans.set(e.id, n);
        debt += n;
        break;
      case "pay": {
        const remaining = loans.get(e.ref!) ?? 0n;
        check(n <= remaining, "الدفعة تتجاوز المتبقي من هذا الدين.");
        loans.set(e.ref!, remaining - n);
        cash -= n;
        debt -= n;
        repaid += n;
        break;
      }
      case "reserve":
      case "release": {
        check(!purchases.has(key), "لا يمكن التخصيص بعد الشراء.");
        const delta = e.kind === "reserve" ? n : -n;
        check(
          held + delta >= 0n,
          "المبلغ يتجاوز التخصيص القائم في هذا التاريخ.",
        );
        reserved.set(key, held + delta);
        assigned += delta;
        break;
      }
      case "buy":
        check(!purchases.has(key), "سُجل الشراء بالفعل.");
        purchases.add(key);
        assigned -= held;
        reserved.set(key, 0n);
        cash -= n;
        spent += n;
        break;
      case "commitment":
        break;
      default:
        cash -= n;
        spent += n;
    }
    ledger.push({
      entry: e,
      cash,
      debt,
      delta: e.kind === "opening" ? 0n : cash - before,
    });
  }
  return {
    ledger,
    earned,
    spent,
    cash,
    assigned,
    free: cash - assigned,
    debt,
    repaid,
    reserved,
    loans,
    purchases,
  };
}

// Keep exact fractions until the monthly total, then round once to a centime.
export function payslips(rows: Entry[], year: number) {
  const result: {
    staff: Entry;
    month: string;
    due: string;
    total: bigint;
    paid: bigint;
    left: bigint;
    advance: bigint;
  }[] = [];
  const related = new Map<string, Entry[]>();
  for (const e of rows) {
    if (
      !e.ref ||
      (e.kind !== "wage" && e.kind !== "advance" && e.kind !== "salary")
    )
      continue;
    const list = related.get(e.ref) ?? [];
    list.push(e);
    related.set(e.ref, list);
  }
  for (const staff of rows.filter((e) => e.kind === "staff")) {
    const list = related.get(staff.id) ?? [];
    const changes = list.filter((e) => e.kind === "wage").sort(byDay);
    const payments = list.filter(
      (e) => e.kind === "salary" || e.kind === "advance",
    );
    for (const prior of staff.arrears ?? []) {
      const total = BigInt(prior.total);
      const paid =
        BigInt(prior.paid) +
        sum(payments.filter((e) => e.month === prior.month));
      check(paid <= total, "الدفعات تتجاوز المتبقي من راتب سنة سابقة.");
      result.push({
        staff,
        month: prior.month,
        due: prior.due,
        total,
        paid,
        left: total - paid,
        advance: BigInt(prior.advance),
      });
    }
    for (let m = 1; m <= 12; m++) {
      const month = year + "-" + String(m).padStart(2, "0");
      const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
      const date = (d: number) => month + "-" + String(d).padStart(2, "0");
      const transfers = payments.filter((e) => e.month === month);
      if (staff.day! > date(length) || (staff.end && staff.end < date(1))) {
        check(!transfers.length, "الشهر المحدد خارج فترة العمل.");
        continue;
      }
      let salary = staff,
        units = 0n;
      for (let i = 1; i <= length; i++) {
        const d = date(i);
        if (d < staff.day! || (staff.end && d > staff.end)) continue;
        salary = changes.findLast((e) => e.day! <= d) ?? staff;
        units += amount(salary);
      }
      const total = (units + BigInt(Math.floor(length / 2))) / BigInt(length);
      const paid = sum(transfers);
      check(
        total >= paid,
        "مجموع التسبيق والدفعات يتجاوز راتب الشهر. سجّل المكافأة منفصلة.",
      );
      const scheduled = date(Math.min(salary.due!, length));
      result.push({
        staff,
        month,
        due: scheduled < staff.day! ? staff.day! : scheduled,
        total,
        paid,
        left: total - paid,
        advance: sum(transfers.filter((e) => e.kind === "advance")),
      });
    }
  }
  return result;
}
export function obligations(rows: Entry[], year: number) {
  const settled = new Set(
    rows.filter((e) => e.kind === "settle").map((e) => e.ref),
  );
  const open = rows.filter(
    (e) => e.kind === "commitment" && !settled.has(e.id),
  );
  const salaries = payslips(rows, year);
  return {
    open,
    salaries,
    total: sum(open) + salaries.reduce((s, v) => s + v.left, 0n),
  };
}
export function allocatedBefore(rows: Entry[], record: Entry) {
  const index = rows.findIndex((e) => e.id === record.id);
  const prior = rows.filter(
    (e, i) =>
      e.id !== record.id &&
      (byDay(e, record) < 0 ||
        (byDay(e, record) === 0 && (index < 0 || i < index))),
  );
  return balance(prior).free;
}
