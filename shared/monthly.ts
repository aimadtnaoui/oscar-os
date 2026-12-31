import { z } from "zod";
import { firstYear } from "./workspace.js";
import { shift } from "./discipline.js";
import type { Goal } from "./annual/model.js";

export const firstMonth = firstYear + "-01";
export const monthKey = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .min(7)
  .refine((m) => m >= firstMonth);
export function monthEnd(month: string) {
  const days = new Date(
    Date.UTC(+month.slice(0, 4), +month.slice(5), 0),
  ).getUTCDate();
  return month + "-" + days;
}
export function adjacent(month: string, forward: boolean) {
  return shift(
    forward ? monthEnd(month) : month + "-01",
    forward ? 1 : -1,
  ).slice(0, 7);
}
export function lastMonth(today: string) {
  if (today.slice(0, 7) === "9999-12") return "9999-12";
  const next = adjacent(today.slice(0, 7), true);
  return next < firstMonth ? firstMonth : next;
}

// Calendar days through today, independent of the length of a Moroccan day.
export function pace(start: string, end: string, today: string) {
  if (today < start) return 0;
  if (today >= end) return 100;
  const elapsed = (day: string) =>
    Date.parse(day) - Date.parse(start) + 86400000;
  return (100 * elapsed(today)) / elapsed(end);
}
export function annualRange(goal: Goal, year: number) {
  return {
    start: year + "-01-01",
    end: goal.deadline ?? (goal.month ? monthEnd(goal.month) : year + "-12-31"),
  };
}
export function annualPace(goal: Goal, book: { year: number; today: string }) {
  const { start, end } = annualRange(goal, book.year);
  return pace(start, end, book.today);
}
export const sources = {
  check: "علامة إنجاز يدوية",
  growth: "صافي نمو عضويات المجموعات",
  discipline: "نسبة الانضباط من الالتزامات المستحقة",
  hair: "جلسات بروتين الشعر المسجلة",
  expenses: "المصاريف الفعلية",
  ceiling: "شرط · عدم تجاوز سقف المصاريف",
  clean: "شرط · عدم الاقتراض",
  manual: "يدوي · مجموع الإنجازات المسجّلة هنا",
  earned: "المالية · الدخل المكتسب خلال الشهر",
  net: "المالية · صافي الحركات النقدية المؤرخة دون الافتتاحي",
  pay: "الديون · مجموع التسديدات خلال الشهر",
  aid: "المالية · مجموع المساعدات خلال الشهر",
  habits: "الانضباط · عدد العادات المستحقة المنجزة",
};
const id = z.uuidv4();
const value = z.string().regex(/^[1-9]\d{0,18}$/);
const item = z.strictObject({
  id,
  day: z.iso.date(),
  value,
  note: z.string().trim().max(300),
});
const goal = z.strictObject({
  id,
  title: z.string().trim().min(1).max(120),
  source: z.enum(Object.keys(sources) as (keyof typeof sources)[]),
  unit: z.string().trim().min(1).max(24),
  target: value,
  annual: id.nullable(),
  note: z.string().trim().max(300).optional(),
  reminder: z.iso.datetime({ local: true, precision: -1 }).optional(),
});
const notes = z.string().trim().max(4000);
const review = z.strictObject({
  achievements: notes,
  reasons: notes,
  lessons: notes,
  improvements: notes,
  complete: z.boolean(),
});
export const planSchema = z.strictObject({
  goals: z
    .array(goal.extend({ logs: z.array(item).max(500), from: id.optional() }))
    .max(100),
  review: review.nullable(),
  initialized: z.literal(true).optional(),
});
export type Plan = z.infer<typeof planSchema>;
export type MonthlyGoal = Plan["goals"][number];
export type Log = z.infer<typeof item>;
export type Review = z.infer<typeof review>;
const revision = z.int().nonnegative();
const change = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), goal }),
  z.strictObject({ action: z.literal("delete"), id }),
  z.strictObject({ action: z.literal("log"), id, item }),
  z.strictObject({ action: z.literal("remove"), id, log: id }),
  z.strictObject({ action: z.literal("review"), review }),
  z.strictObject({ action: z.literal("copy"), id, previous: revision }),
  z.strictObject({
    action: z.literal("replay"),
    before: planSchema,
    after: planSchema,
    signature: z.string().length(64),
    redo: z.boolean(),
  }),
]);
export type MonthlyChange = z.infer<typeof change>;
export const monthlyInput = z.union([
  z.strictObject({ month: monthKey.optional() }),
  z.strictObject({ month: monthKey, revision, request: id, change }),
]);
export type MonthlyInput = z.infer<typeof monthlyInput>;
export type MonthlyFrame = {
  today: string;
  refreshMs: number;
  month: string;
  revision: number;
  plan: Plan;
  links: { id: string; name: string; mode: Goal["mode"] }[];
  core: MonthlyGoal[];
  awards: import("./annual/milestones.js").Award[];
  targets: Targets;
  nextTargets: Targets | null;
  debt: string;
  current: { net: string | null; growth: string | null };
  records: string[];
  series: Record<string, MonthlyScore>;
  earned: string;
  expenses: string;
  discipline: number | null;
  completed: number;
  nextRevision: number;
  copied: string[];
};

export type Core = "net" | "growth" | "pay";
export type Targets = Record<
  Core,
  { original: string; adjusted: string; initial?: string; level?: number }
>;
export type MonthlyScore = {
  values: string[];
  value: string;
  percent: number;
  done: boolean;
  days?: number[];
  unknown?: boolean;
  pending?: boolean;
  closed?: boolean;
};
export const coreTitles = {
  net: "جمع المال",
  growth: "زيادة أعضاء الجروبات",
  pay: "تسديد الديون",
};
export function sourceUnit(source: MonthlyGoal["source"]) {
  switch (source) {
    case "growth":
      return "عضو";
    case "discipline":
      return "%";
    case "hair":
      return "جلسة";
    case "clean":
      return "قرض";
    case "check":
      return "إنجاز";
    case "habits":
    case "manual":
      return "مرة";
    default:
      return "درهم";
  }
}
export function standardGoals(
  month: string,
  plan: Plan,
  members: string | null = null,
  care: string | null = null,
): Plan {
  if (month !== "2027-01" || plan.initialized) return plan;
  const defaults: MonthlyGoal[] = [
    {
      title: "الانضباط اليومي",
      source: "discipline",
      target: "7000",
      annual: null,
    },
    { title: "بروتين الشعر", source: "hair", target: "100", annual: care },
    {
      title: "عدم الاقتراض نهائياً",
      source: "clean",
      target: "100",
      annual: null,
    },
    {
      title: "إيجاد طريقة فعالة لتكبير الجروبات",
      source: "check",
      target: "100",
      annual: members,
    },
  ].map((g, i) => ({
    ...g,
    id: "20270100-0000-4000-8000-00000000000" + i,
    source: g.source as MonthlyGoal["source"],
    unit: sourceUnit(g.source as MonthlyGoal["source"]),
    logs: [],
  }));
  return {
    ...plan,
    initialized: true,
    goals: [
      ...plan.goals,
      ...defaults
        .filter(
          (d) => !plan.goals.some((g) => g.id === d.id || g.title === d.title),
        )
        .slice(0, 100 - plan.goals.length),
    ],
  };
}
