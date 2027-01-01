import { z } from "zod";
import { firstYear } from "../workspace.js";

export const areas = {
  main: "الهدف الرئيسي",
  finance: "الأهداف المالية",
  business: "الأعمال ومصادر الربح",
  life: "الحياة الشخصية",
  work: "السيتاب وفريق العمل",
};
export const modes = {
  income: "رصيد نقدي مستهدف",
  purchase: "ادخار وشراء",
  debt: "سداد الديون",
  clean: "عدم الاقتراض",
  support: "مساعدات",
  members: "نمو العضويات",
  platforms: "منصات",
  event: "مناسبة",
  body: "قياسات ولياقة",
  collection: "مشتريات بعدد محدد",
  wish: "قائمة رغبات",
  care: "عناية وروتين",
  setup: "تجهيزات",
  team: "توظيف ورواتب",
  steps: "قائمة مهام",
};
export const kinds = {
  goal: "هدف",
  opening: "رصيد افتتاحي",
  earned: "دخل مكتسب",
  gift: "هدية",
  cost: "مصروف",
  legacy: "دين سابق",
  loan: "اقتراض جديد",
  pay: "تسديد دين",
  reserve: "تخصيص",
  release: "تحرير تخصيص",
  buy: "تأكيد الشراء",
  aid: "مساعدة",
  group: "مجموعة",
  reading: "تحديث العضوية",
  platform: "منصة",
  task: "تحضير أو مهمة",
  occurred: "تأكيد وقوع المناسبة",
  metric: "مؤشر قياس",
  measure: "قراءة جديدة",
  routine: "ربط عادة",
  photo: "صورة خاصة",
  want: "عنصر مرغوب",
  item: "شراء قطعة",
  owned: "تجهيز مملوك سابقًا",
  sale: "بيع ممتلكات",
  treatment: "جلسة بروتين",
  staff: "موظف",
  wage: "تغيير الأجر",
  advance: "تسبيق",
  salary: "دفع راتب",
  bonus: "مكافأة",
  commitment: "التزام مقبل",
  settle: "دفع التزام",
};
export type Kind = keyof typeof kinds;
export type Mode = keyof typeof modes;
export const actions: Record<Mode, Kind[]> = {
  income: ["earned", "gift"],
  purchase: ["reserve", "release", "buy"],
  debt: ["legacy", "loan", "pay"],
  clean: ["loan"],
  support: ["aid"],
  members: ["group", "reading"],
  platforms: ["platform", "earned"],
  event: ["task", "cost", "occurred"],
  body: ["metric", "measure", "photo", "routine", "cost"],
  collection: ["item"],
  wish: ["want", "item"],
  care: ["routine", "treatment", "photo", "cost"],
  setup: ["want", "owned", "item", "sale", "photo"],
  team: ["staff", "wage", "advance", "salary", "bonus"],
  steps: ["task"],
};
export const general: Kind[] = [
  "earned",
  "gift",
  "cost",
  "opening",
  "legacy",
  "loan",
  "pay",
  "sale",
  "commitment",
  "settle",
];
export const counts: Mode[] = ["members", "platforms", "team", "collection"];
export const budgets: Mode[] = [
  "income",
  "purchase",
  "event",
  "collection",
  "support",
];
export const references: Partial<Record<Kind, Kind[]>> = {
  pay: ["loan", "legacy"],
  reading: ["group"],
  measure: ["metric"],
  item: ["want"],
  sale: ["item", "owned"],
  salary: ["staff"],
  advance: ["staff"],
  bonus: ["staff"],
  wage: ["staff"],
  settle: ["commitment"],
};
export const needsRef = (k: Kind) =>
  !!references[k] && k !== "item" && k !== "sale";
const money = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((v) => v.length < 19 || v <= "9223372036854775807");
const text = z.string().trim().min(1).max(140);
const id = z.uuidv4().toLowerCase();
const positive = z.int().positive();
const year = z.int().min(firstYear).max(9999);
const date = z.iso.date();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[012])$/);
export const entry = z.strictObject({
  id,
  kind: z.enum(Object.keys(kinds) as Kind[]),
  goal: id.optional(),
  ref: id.optional(),
  mode: z.enum(Object.keys(modes) as Mode[]).optional(),
  area: z.enum(Object.keys(areas) as (keyof typeof areas)[]).optional(),
  art: z.enum(["car", "phone"]).optional(),
  priority: z.enum(["high", "normal", "low"]).optional(),
  rank: z.int().min(0).optional(),
  name: text.optional(),
  category: text.optional(),
  note: text.max(500).optional(),
  contact: text.optional(),
  role: text.optional(),
  model: text.optional(),
  day: date.optional(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  deadline: date.optional(),
  end: date.optional(),
  next: date.optional(),
  month: month.optional(),
  due: positive.max(31).optional(),
  amount: money.optional(),
  expected: money.optional(),
  count: z.int().nonnegative().optional(),
  value: money.optional(),
  baseline: money.optional(),
  habit: positive.optional(),
  done: z.boolean().optional(),
  photo: id.optional(),
  url: z
    .url({ protocol: /^https?$/ })
    .max(1000)
    .optional(),
});
// Derived fields belong to the read model only. The strict write schema above
// never accepts carry data, signed amounts or the reserved opening key.
const bookEntry = entry.extend({
  id: z.union([id, z.literal("opening")]),
  amount: z
    .string()
    .regex(/^-?\d+$/)
    .optional(),
  carriedFrom: year.optional(),
  arrears: z
    .array(
      z.object({
        month,
        due: date,
        total: money,
        paid: money,
        advance: money,
      }),
    )
    .optional(),
});
export type Entry = z.infer<typeof bookEntry>;
export type Goal = Entry & {
  kind: "goal";
  mode: Mode;
  area: keyof typeof areas;
  name: string;
};
export function isGoal(e: Entry): e is Goal {
  return e.kind === "goal";
}
const write = { year, request: id, revision: z.int().nonnegative() };
export const labelChange = z.strictObject({
  list: z.enum(["sources", "categories"]),
  name: text,
  visible: z.boolean(),
});
export type LabelChange = z.infer<typeof labelChange>;
export const defaults = {
  sources: ["Mavely", "بينين"],
  categories: [
    "الطعام",
    "النقل",
    "السكن",
    "الفواتير",
    "الصحة",
    "الملابس",
    "العمل",
    "الترفيه",
    "العائلة",
    "العناية الشخصية",
    "أخرى",
  ],
};
export const labelKey = (name: string) =>
  name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export const pinList = z.array(id).max(10000);
export const input = z.union([
  z.strictObject({ year }),
  z.strictObject({ year, history: id }),
  z.strictObject({ year, previous: z.literal(true) }),
  z.strictObject({
    ...write,
    put: entry,
    remember: z.boolean().optional(),
    jpeg: z
      .string()
      .max(960000)
      .regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/)
      .optional(),
  }),
  z.strictObject({
    ...write,
    reverse: positive,
    redo: z.boolean(),
    signature: z.string().length(64),
  }),
  z.strictObject({ ...write, label: labelChange }),
  z.strictObject({ ...write, remove: id }),
  z.strictObject({ ...write, pins: pinList }),
  z.strictObject({ ...write, order: z.array(id).min(1).max(10000) }),
  z.strictObject({ ...write, initial: z.array(entry).min(1).max(100) }),
]);
export type RequestBody = z.infer<typeof input>;
export type Change =
  | { put: Entry; jpeg?: string; remember?: boolean }
  | { label: LabelChange }
  | { remove: string }
  | { pins: string[] }
  | { order: string[] }
  | { initial: Entry[] };
const forecast = z.object({
  id,
  status: z.enum(["projected", "unavailable", "funded", "reached"]),
  date: date.optional(),
  change: z.number().optional(),
});
export type Forecast = z.infer<typeof forecast>;
export const bookSchema = z.object({
  forecasts: z.array(forecast).max(4).optional(),
  year,
  today: date,
  revision: z.int().nonnegative(),
  refreshMs: z.int().positive().optional(),
  entries: z.array(bookEntry),
  pins: pinList.optional(),
  catalog: z
    .object({ sources: z.array(text), categories: z.array(text) })
    .optional(),
  initialized: z.boolean(),
  receipt: z
    .object({
      before: z.int().nonnegative(),
      after: positive,
      signature: z.string(),
    })
    .optional(),
});
export type Book = z.infer<typeof bookSchema>;
export type Prior = { entry: Entry; removed: boolean; at: string };
export class Rule extends Error {}
export function requireRule(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Rule(message);
}
export function toUnits(raw: string) {
  const normalized = raw.trim().replace(",", ".");
  requireRule(
    /^\d{1,17}(\.\d{1,2})?$/.test(normalized),
    "أدخل قيمة موجبة أو صفرًا بمنزلتين عشريتين كحد أقصى.",
  );
  const [whole, fraction = ""] = normalized.split(".");
  const n = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0"));
  requireRule(n <= 9223372036854775807n, "المبلغ كبير جدًا.");
  return String(n);
}
export const amount = (e: Entry) => BigInt(e.amount ?? "0");
export function rate(n: bigint, d: bigint) {
  if (d <= 0n) return null;
  if (n >= d) return 100;
  if (n <= 0n) return 0;
  return Math.min(99.9, Number((n * 1000n + d / 2n) / d) / 10);
}
export const outflows: Kind[] = [
  "cost",
  "buy",
  "aid",
  "platform",
  "item",
  "salary",
  "advance",
  "bonus",
  "treatment",
  "settle",
];
export const cashKinds: Kind[] = [
  "earned",
  "gift",
  "opening",
  "loan",
  "sale",
  "pay",
  ...outflows,
];
export const goalEntries = (entries: Entry[], g: Goal) =>
  entries.filter((e) =>
    g.mode === "income"
      ? cashKinds.includes(e.kind)
      : g.mode === "debt"
        ? ["loan", "legacy", "pay"].includes(e.kind)
        : g.mode === "clean"
          ? e.kind === "loan"
          : e.goal === g.id,
  );
export const byDay = (a: Entry, b: Entry) =>
  (a.day ?? "").localeCompare(b.day ?? "") ||
  Number(b.kind === "opening") - Number(a.kind === "opening") ||
  // Original insertion order breaks ties, including legacy entries without times.
  (a.time ?? "").localeCompare(b.time ?? "");

// Reversible retirement of the legacy occasion. Never delete its journal or payments.
export function retiredOccasion(entry: Partial<Entry>, year: number) {
  return (
    year === 2027 &&
    entry.mode === "event" &&
    /^(ال)?خطوبة$/.test(entry.name?.trim() ?? "")
  );
}
