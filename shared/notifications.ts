import { z } from "zod";
export const labels = {
  habits: "الانضباط اليومي",
  debt: "استحقاق دين",
  salary: "الرواتب",
  goal: "الأهداف",
  moments: "ذكريات الشهر",
  protein: "جلسة البروتين",
  review: "المراجعة الشهرية",
  planning: "خطة الشهر",
  summary: "الملخص الشهري",
  personal: "تذكير شخصي",
};
export type Category = keyof typeof labels;
export const categories = Object.keys(labels) as Category[];
export const destinations: Record<Category, string> = {
  habits: "#discipline",
  debt: "#finance",
  salary: "#finance",
  goal: "#goals",
  moments: "#vault/moments",
  protein: "#goals",
  review: "#goals/monthly",
  planning: "#goals/monthly",
  summary: "#evolution",
  personal: "#settings/notifications",
};
const clock = z.iso.time({ precision: -1 });
const days = z.int().min(1).max(31);
const rule = z.strictObject({ enabled: z.boolean(), time: clock });
const advance = rule.extend({ days });
export const preferences = z.strictObject({
  enabled: z.boolean(),
  quiet: z
    .strictObject({ enabled: z.boolean(), start: clock, end: clock })
    .refine((v) => !v.enabled || v.start !== v.end),
  habits: rule,
  debt: advance,
  salary: advance,
  goal: advance,
  moments: rule,
  protein: advance,
  review: rule.default({ enabled: true, time: "21:00" }),
  planning: rule.default({ enabled: true, time: "10:00" }),
  summary: rule,
  personal: z.strictObject({ enabled: z.boolean() }),
});
export type Preferences = z.infer<typeof preferences>;
export const defaults: Preferences = {
  enabled: true,
  quiet: { enabled: true, start: "23:00", end: "10:00" },
  habits: { enabled: true, time: "10:00" },
  debt: { enabled: true, time: "16:00", days: 3 },
  salary: { enabled: true, time: "15:00", days: 3 },
  goal: { enabled: true, time: "17:00", days: 7 },
  moments: { enabled: true, time: "20:00" },
  protein: { enabled: true, time: "15:00", days: 7 },
  review: { enabled: true, time: "21:00" },
  planning: { enabled: true, time: "10:00" },
  summary: { enabled: true, time: "20:00" },
  personal: { enabled: true },
};
const id = z.int().positive();
const revision = z.int().nonnegative();
const device = z.string().regex(/^[0-9a-f]{64}$/);
const text = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]*$/u);
const reminder = z.strictObject({
  key: z.uuidv4(),
  revision,
  at: z.iso.datetime({ local: true, precision: -1 }).length(16),
  title: text(120).min(1),
  note: text(500),
});
export type Reminder = z.infer<typeof reminder>;
export const subscription = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  keys: z.strictObject({
    auth: z.base64url().length(22),
    p256dh: z.base64url().length(87),
  }),
});
export type Subscription = z.infer<typeof subscription>;
export const inboxEdit = z.strictObject({
  field: z.enum(["seen", "removed"]),
  ids: z.array(id).nonempty(),
  signature: z.string().length(64),
});
export type InboxEdit = z.infer<typeof inboxEdit>;
export const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("count") }),
  z.strictObject({
    action: z.literal("replayInbox"),
    edit: inboxEdit,
    redo: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("reactivate"),
    key: z.uuidv4(),
    revision: id,
  }),
  z.strictObject({ action: z.literal("list"), before: id.optional() }),
  z.strictObject({ action: z.literal("read"), id }),
  z.strictObject({ action: z.literal("readAll"), through: id }),
  z.strictObject({ action: z.literal("remove"), id }),
  z.strictObject({
    action: z.literal("settings"),
    selected: z.uuidv4().optional(),
  }),
  z.strictObject({ action: z.literal("save"), revision, preferences }),
  z.strictObject({ action: z.literal("remind"), reminder }),
  z.strictObject({
    action: z.literal("cancel"),
    key: z.uuidv4(),
    revision: id,
  }),
  z.strictObject({
    action: z.literal("subscribe"),
    subscription,
    label: text(60).min(1),
  }),
  z.strictObject({ action: z.literal("revoke"), device }),
  z.strictObject({
    action: z.literal("test"),
    device,
    delay: z.literal(30).optional(),
  }),
]);
export type Command = z.infer<typeof command>;
export type Notice = {
  id: number;
  category: Category;
  detail: string;
  created: number;
  seen: boolean;
};
export type Inbox = { unread: number; items: Notice[]; more: boolean };
export type Configuration = {
  revision: number;
  preferences: Preferences;
  reminders: Reminder[];
  devices: {
    id: string;
    label: string;
    registered: number;
    current: boolean;
  }[];
  publicKey: string | null;
  now: string;
};
