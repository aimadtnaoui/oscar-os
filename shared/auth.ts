import { z } from "zod";
export const lockTimes = [0, 1, 2, 5, 10, 15, 30, -1] as const;
export const pin = z.string().regex(/^[0-9]{4}$/);
export const answer = z.string().regex(/^(0[1-9]|1[0-2])\/[0-9]{4}$/);
export const question = "ما هو أسوأ شهر في حياتك؟";
export const normalizeWord = (word: string) =>
  word
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Pd}_]+/gu, "");
const word = z
  .string()
  .max(128)
  .transform(normalizeWord)
  .pipe(z.string().min(12).max(128).regex(/\p{L}/u));
const words = z
  .array(word)
  .min(1)
  .max(4)
  .transform((list) => [...new Set(list)]);
const current = z.string().min(1).max(256);
const trust = z.boolean().optional();
const device = z.uuidv4();
export const authAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("login"), password: current, trust }),
  z.strictObject({
    action: z.literal("setup"),
    current,
    pin,
    words,
    answer,
    trust,
  }),
  z.strictObject({ action: z.literal("pin"), current: pin, pin }),
  z.strictObject({ action: z.literal("words"), current: pin, words }),
  z.strictObject({ action: z.literal("answer"), current: pin, answer }),
  z.strictObject({
    action: z.literal("timeout"),
    current: pin,
    minutes: z.union(lockTimes.map((n) => z.literal(n))),
  }),
  z.strictObject({ action: z.literal("word"), word }),
  z.strictObject({ action: z.literal("question"), answer }),
  z.strictObject({ action: z.literal("reset"), pin }),
  z.strictObject({ action: z.literal("devices") }),
  z.strictObject({
    action: z.literal("revoke"),
    current: pin,
    device: z.union([device, z.literal("others")]),
  }),
  z.strictObject({ action: z.literal(["pulse", "pause", "lock"]), device }),
]);
export type AuthAction = z.infer<typeof authAction>;
export type Device = {
  id: string;
  label: string;
  login: number;
  seen: number;
  current: boolean;
  trusted: boolean;
  active: boolean;
};
export type AuthMode = {
  pin: boolean;
  ready: boolean;
  minutes: number;
  device: string;
  trusted: boolean;
};
