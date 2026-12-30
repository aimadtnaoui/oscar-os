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
  links: { id: string; name: string }[];
  series: Record<string, { values: string[]; value: string; percent: number }>;
  earned: string;
  expenses: string;
  discipline: number | null;
  completed: number;
  nextRevision: number;
  copied: string[];
};
