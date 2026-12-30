import { z } from "zod";
import { firstYear } from "./workspace.js";

export const axes = {
  finance: "التطور المالي",
  discipline: "الانضباط الشخصي",
  goals: "الأهداف السنوية",
  monthly: "الأهداف الشهرية",
  groups: "مجموعات فيسبوك",
  body: "الجسم والمظهر",
  years: "عبر السنوات",
};
export type Axis = keyof typeof axes;
export const intervals = {
  week: "أسبوع",
  month: "شهر",
  quarter: "ربع سنة",
  year: "سنة",
  all: "كل السنوات",
};
export type Interval = keyof typeof intervals;
export const periods = Object.keys(intervals) as Interval[];
export const axisIds = Object.keys(axes) as Axis[];
export type Unit = "mad" | "percent" | "count" | "members" | "measure" | "none";
type Method =
  "closing" | "sum" | "ratio" | "observed" | "growth" | "events" | "state";
const annual: Interval[] = ["year"],
  within = periods.filter((p) => p !== "all");
function metric(
  axis: Axis,
  title: string,
  source: string,
  unit: Unit,
  aggregate: Method,
  supported: Interval[] = periods,
) {
  return {
    axis,
    title,
    source,
    unit,
    aggregate,
    periods: supported,
    change:
      unit === "none" ? "none" : unit === "percent" ? "points" : "difference",
  };
}
export const registry = {
  monthlyGoals: metric(
    "monthly",
    "نتائج الشهر",
    "الأهداف الشهرية وسجلات الإنجاز",
    "count",
    "closing",
    ["month", "year"],
  ),
  cash: metric("finance", "الرصيد النقدي", "دفتر الحركات", "mad", "closing"),
  flows: metric(
    "finance",
    "المداخيل والمصاريف",
    "الدخل المكتسب والمصاريف",
    "mad",
    "sum",
  ),
  debt: metric(
    "finance",
    "الديون المتبقية",
    "الديون والتسديدات",
    "mad",
    "closing",
  ),
  target: metric(
    "finance",
    "الهدف النقدي",
    "الرصيد ومستهدف السنة",
    "percent",
    "ratio",
  ),
  sources: metric("finance", "مصادر الدخل", "الدخل المكتسب", "mad", "sum"),
  adherence: metric(
    "discipline",
    "الالتزام العام",
    "جدول العادات والإنجازات",
    "percent",
    "ratio",
  ),
  habits: metric(
    "discipline",
    "العادات",
    "نسخ الجداول والإنجازات",
    "percent",
    "ratio",
  ),
  heat: metric(
    "discipline",
    "خريطة الأيام",
    "الالتزامات المبرمجة",
    "none",
    "events",
    within,
  ),
  checks: metric(
    "discipline",
    "الالتزامات اليومية",
    "سجل الإنجاز",
    "count",
    "sum",
  ),
  overall: metric(
    "goals",
    "التقدم العام",
    "الأهداف ذات الإنجاز المؤرّخ",
    "percent",
    "ratio",
    annual,
  ),
  status: metric(
    "goals",
    "حالات الأهداف",
    "طريقة قياس كل هدف",
    "none",
    "state",
    annual,
  ),
  individual: metric(
    "goals",
    "مسار كل هدف",
    "العمليات المرتبطة",
    "none",
    "state",
    annual,
  ),
  milestones: metric(
    "goals",
    "خط الإنجازات",
    "الإنجازات المؤرّخة",
    "none",
    "events",
    annual,
  ),
  completed: metric(
    "goals",
    "الإنجازات الشهرية",
    "الإنجازات المؤرّخة",
    "count",
    "sum",
    annual,
  ),
  total: metric(
    "groups",
    "مجموع العضويات",
    "آخر القراءات المسجلة",
    "members",
    "observed",
    within,
  ),
  readings: metric(
    "groups",
    "مقارنة المجموعات",
    "القراءات المطلقة",
    "members",
    "observed",
    within,
  ),
  growth: metric(
    "groups",
    "صافي النمو",
    "فروق القراءات",
    "members",
    "growth",
    within,
  ),
  ranking: metric(
    "groups",
    "ترتيب المجموعات",
    "آخر قراءة لكل مجموعة",
    "none",
    "state",
    within,
  ),
  audience: metric(
    "groups",
    "هدف العضويات",
    "هدف السنة والقراءات",
    "percent",
    "ratio",
    within,
  ),
  measurements: metric(
    "body",
    "الوزن وقياسات الجسم",
    "قراءات مؤشرات الجسم",
    "measure",
    "observed",
    within,
  ),
  sport: metric(
    "body",
    "الالتزام بالرياضة",
    "عادة الرياضة والروابط المسجلة",
    "percent",
    "ratio",
    within,
  ),
  photos: metric(
    "body",
    "مقارنة الصور",
    "صور الجسم والعناية",
    "none",
    "events",
    ["all"],
  ),
  care: metric(
    "body",
    "سجلّ العناية",
    "جلسات البروتين والعناية",
    "none",
    "events",
    within,
  ),
  closing: metric(
    "years",
    "رصيد نهاية السنة",
    "الإقفال السنوي",
    "mad",
    "closing",
    ["all"],
  ),
  yearlyFlows: metric(
    "years",
    "الدخل والمصاريف",
    "العمليات السنوية",
    "mad",
    "sum",
    ["all"],
  ),
  yearlyRate: metric(
    "years",
    "الانضباط السنوي",
    "الالتزامات المبرمجة",
    "percent",
    "ratio",
    ["all"],
  ),
  achieved: metric(
    "years",
    "الأهداف المحققة",
    "حالة الأهداف الفعلية",
    "count",
    "closing",
    ["all"],
  ),
};
export type Metric = keyof typeof registry;
export const metricIds = Object.keys(registry) as Metric[];
const interval = z.enum(periods);
const axis = z.enum(axisIds);
const keys = z.enum(metricIds);
const order = <T extends string>(schema: z.ZodType<T>, ids: T[]) =>
  z
    .array(schema)
    .max(ids.length)
    .refine((list) => new Set(list).size === list.length);
export const layout = z.strictObject({
  axes: order(axis, axisIds),
  metrics: order(keys, metricIds),
  hiddenAxes: order(axis, axisIds),
  hidden: order(keys, metricIds),
  period: interval,
});
export type Layout = z.infer<typeof layout>;
export function arrange(saved?: Layout): Layout {
  const append = <T extends string>(list: T[], ids: T[]) => [
    ...list,
    ...ids.filter((i) => !list.includes(i)),
  ];
  return {
    axes: append(saved?.axes ?? [], axisIds),
    metrics: append(saved?.metrics ?? [], metricIds),
    hiddenAxes: saved?.hiddenAxes ?? [],
    hidden: saved?.hidden ?? [],
    period: saved?.period ?? "year",
  };
}
export const visible = (l: Layout, a: Axis) =>
  l.metrics.filter((m) => registry[m].axis === a && !l.hidden.includes(m));
export const available = (l: Layout) =>
  l.axes.filter((a) => !l.hiddenAxes.includes(a) && visible(l, a).length);
export const options = (l: Layout, a: Axis) =>
  periods.filter((p) =>
    visible(l, a).some((m) => registry[m].periods.includes(p)),
  );
export const evolutionInput = z.union([
  z.strictObject({
    year: z.int().min(firstYear).max(9999),
    axis: axis.optional(),
    period: interval.optional(),
    focus: z.iso.date().optional(),
  }),
  z.strictObject({
    revision: z.int().nonnegative(),
    save: layout.refine((l) => available(arrange(l)).length > 0),
  }),
]);
export type EvolutionInput = z.infer<typeof evolutionInput>;
export type Point = { day: string; value: string | null };
export type Series = {
  name: string;
  points: Point[];
  value: string | null;
  previous: string | null;
  unit?: Unit;
  description?: string;
};
export type EventRow = { day: string; label: string; planned?: boolean };
export type GoalRow = {
  id: string;
  name: string;
  status: "مكتمل" | "قيد الإنجاز" | "لم يبدأ";
  detail: string;
  series?: Series;
};
export type Metrics = {
  lines: Partial<Record<Metric, Series[]>>;
  days?: { day: string; done: number; total: number; percent: number | null }[];
  goals?: GoalRow[];
  events?: EventRow[];
  photos?: { day: string; id: string; label: string }[];
  ranking?: { name: string; count: string | null }[];
  notes?: Partial<Record<Metric, string>>;
};
export type Frame = Metrics & {
  layout: Layout;
  revision: number;
  axis: Axis;
  period: Interval;
  today: string;
  start: string;
  end: string;
  previousStart: string | null;
  previousEnd: string | null;
  refreshMs: number;
};
