import {
  actions,
  amount,
  budgets,
  byDay,
  counts,
  general,
  isGoal,
  needsRef,
  references,
  requireRule as check,
  type Entry,
  type Kind,
} from "./model.js";
import { ledgerKinds, allocatedBefore, balance, payslips } from "./money.js";

export const dated: Kind[] = [
  "opening",
  "earned",
  "gift",
  "cost",
  "pay",
  "reserve",
  "release",
  "buy",
  "aid",
  "reading",
  "platform",
  "occurred",
  "measure",
  "photo",
  "item",
  "sale",
  "treatment",
  "staff",
  "wage",
  "salary",
  "advance",
  "bonus",
  "commitment",
  "settle",
];
export const named: Kind[] = [
  "goal",
  "earned",
  "gift",
  "cost",
  "legacy",
  "loan",
  "group",
  "platform",
  "task",
  "metric",
  "want",
  "item",
  "owned",
  "treatment",
  "staff",
  "commitment",
  "sale",
];
export const priced: Kind[] = [
  "opening",
  "earned",
  "gift",
  "cost",
  "legacy",
  "loan",
  "pay",
  "reserve",
  "release",
  "buy",
  "platform",
  "item",
  "sale",
  "treatment",
  "staff",
  "wage",
  "salary",
  "advance",
  "bonus",
  "commitment",
  "settle",
];
const nullableZero: Kind[] = [
  "opening",
  "platform",
  "item",
  "treatment",
  "buy",
];
export function validate(
  entries: Entry[],
  year: number,
  today: string,
  edited?: Entry,
  previous?: Entry,
  {
    retired = new Set<string>(),
    existing = [],
  }: { retired?: Set<string>; existing?: Entry[] } = {},
) {
  // Older books may already have several targets. Do not block unrelated
  // payments or silently delete them. Reject every increase beyond one.
  const cashGoals = (rows: Entry[]) =>
    rows.filter((e) => e.mode === "income" && !retired.has(e.id)).length;
  check(
    cashGoals(entries) <= Math.max(1, cashGoals(existing)),
    "يوجد هدف للرصيد النقدي لهذه السنة. عدّل قيمته بدل إضافة هدف آخر.",
  );
  const map = new Map(entries.map((e) => [e.id, e]));
  const seen = new Set<string>();
  function once(key: string) {
    check(!seen.has(key), "توجد عملية أو تسمية مطابقة مسبقًا.");
    seen.add(key);
  }
  check(map.size === entries.length, "معرّف مكرر.");
  for (const e of entries) {
    if (e.carriedFrom) continue;
    const k = e.kind;
    const parent = e.goal ? map.get(e.goal) : undefined;
    if (e.time) check(ledgerKinds.includes(k), "الوقت خاص بالحركات المالية.");
    if (named.includes(k)) check(e.name, "الاسم مطلوب.");
    if (dated.includes(k)) check(e.day, "التاريخ مطلوب.");
    if (e.day) {
      check(
        k === "legacy"
          ? e.day < year + "-01-01" && e.day >= "1000-01-01"
          : e.day.startsWith(year + "-"),
        "تأكد من السنة وتاريخ الدين السابق.",
      );
      if (!["staff", "wage", "commitment", "task"].includes(k))
        check(e.day <= today, "لا يمكن تسجيل إنجاز أو دفع مستقبلي.");
    }
    if (e.deadline) {
      check(
        k === "goal" || k === "loan" || k === "legacy",
        "الموعد خاص بالهدف أو الدين.",
      );
      if (k === "goal")
        check(
          e.deadline.startsWith(year + "-"),
          "اختر الموعد النهائي ضمن سنة الهدف.",
        );
      else
        check(
          e.deadline >= "1000-01-01" && (!e.day || e.deadline >= e.day),
          "الاستحقاق يسبق تاريخ الاقتراض.",
        );
    }
    if (e.month)
      check(
        e.month.startsWith(year + "-") ||
          (k === "salary" &&
            map.get(e.ref!)?.arrears?.some((a) => a.month === e.month)),
        "اختر شهرًا من السنة المحددة أو راتبًا سابقًا غير مؤدى.",
      );
    if (isGoal(e)) {
      check(e.mode && e.area && !e.goal && !e.ref, "بيانات الهدف غير مكتملة.");
      if (!retired.has(e.id) && e.area === "main") once("main");
      if (e.amount !== undefined)
        check(
          budgets.includes(e.mode) && amount(e) > 0n,
          "أدخل ميزانية أكبر من صفر أو اتركها فارغة.",
        );
      if (e.mode === "income") check(amount(e) > 0n, "حدد الرصيد المستهدف.");
      if (counts.includes(e.mode))
        check(e.count && e.count > 0, "أدخل العدد المستهدف.");
      if (e.mode === "event") check(e.month, "حدد الشهر المستهدف.");
      if (e.art)
        check(e.mode === "purchase", "الصورة الافتراضية مخصصة للمشتريات.");
      continue;
    }
    check(!e.mode && !e.area && !e.art, "حقول الهدف لا تخص هذه العملية.");
    if (e.goal)
      check(
        parent && isGoal(parent) && actions[parent.mode].includes(k),
        "العملية غير صالحة لهذا الهدف.",
      );
    else
      check(
        general.includes(k) ||
          (["wage", "advance", "salary", "bonus"].includes(k) &&
            map.get(e.ref!)?.carriedFrom),
        "اربط العملية بهدف مناسب.",
      );
    if (priced.includes(k))
      check(
        e.amount !== undefined && (nullableZero.includes(k) || amount(e) > 0n),
        "تحقّق من المبلغ.",
      );
    else
      check(
        k === "aid" || e.amount === undefined,
        "هذه العملية لا تتطلب مبلغًا.",
      );
    if (needsRef(k)) check(e.ref, "اختر السجل المرتبط.");
    if (e.ref) {
      const other = map.get(e.ref);
      check(
        other && references[k]?.includes(other.kind),
        "صحّح السجلات المرتبطة أولًا.",
      );
      if (k !== "pay") check(other.goal === e.goal, "مرجع من هدف مختلف.");
      if (other.day && e.day && k !== "settle")
        check(other.day <= e.day, "التاريخ يسبق بداية السجل المرتبط.");
      if (k === "item" || k === "sale" || k === "settle") once(k + e.ref);
      if (k === "settle")
        check(amount(other) === amount(e), "طابق مبلغ الالتزام قبل تسويته.");
      if (k === "wage" && other.end)
        check(e.day! <= other.end, "التعديل بعد انتهاء العمل.");
    }
    if (k === "task" && edited?.id === e.id && e.done && e.day)
      check(e.day <= today, "لا يمكن تسجيل إنجاز مستقبلي.");
    if (k === "opening") once(k);
    if (k === "occurred") once(k + e.goal);
    if (k === "legacy" || k === "loan") check(e.note, "سجّل سبب الدين.");
    if (k === "aid")
      check(
        ["الأم", "الأب"].includes(e.category ?? "") &&
          e.note &&
          (!e.amount || amount(e) > 0n),
        "حدّد المستفيد والسبب واترك المبلغ فارغًا للمساعدة غير المالية.",
      );
    if (k === "reading") check(e.count !== undefined, "أدخل العدد الحالي.");
    if (k === "group" || k === "platform" || k === "metric")
      once(k + e.goal + e.name!.toLowerCase());
    if (k === "metric")
      check(
        e.value && e.baseline && e.value !== e.baseline,
        "حدّد بداية ومستهدفًا مختلفين.",
      );
    if (k === "measure") check(e.value, "أدخل القياس.");
    if (k === "photo") check(e.photo && e.category, "اختر صورة ونوعها.");
    if (k === "routine") {
      check(e.habit, "اختر العادة.");
      once(k + e.goal + e.habit);
    }
    if (k === "treatment" && e.next)
      check(e.next > e.day!, "الموعد القادم بعد الجلسة.");
    if (k === "staff" || k === "wage") check(e.due, "حدّد يوم الاستحقاق.");
    if (k === "staff") check(e.role, "حدد الوظيفة.");
    if (k === "staff" && e.end)
      check(e.end >= e.day!, "تاريخ النهاية قبل بداية العمل.");
    if (k === "wage") once(k + e.ref + e.day);
    if (k === "salary" || k === "advance") check(e.month, "حدّد شهر الراتب.");
  }
  const totals = balance(entries);
  if (
    edited?.kind === "reserve" &&
    (!previous ||
      byDay(edited, previous) !== 0 ||
      amount(edited) > amount(previous))
  ) {
    check(
      totals.free >= 0n && allocatedBefore(entries, edited) >= amount(edited),
      "الرصيد الحر غير كافٍ لهذا التخصيص.",
    );
  }
  payslips(entries, year);
  return totals;
}
