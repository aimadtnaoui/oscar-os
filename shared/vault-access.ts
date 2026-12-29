import { z } from "zod";
import type { Of } from "./vault.js";

export const methodSchema = z.enum(["password", "word", "question"]);
export type Method = z.infer<typeof methodSchema>;
export type Keys = { doc: Of<"keys">; revision: number };
export type KeyInfo = {
  keys: Keys | null;
  ready: boolean;
  salts: Partial<Record<Method, string>>;
  disabled: boolean;
};
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const proof = z.string().regex(/^[A-Za-z0-9+/]{43}=$/);
const box = z.string().regex(/^[A-Za-z0-9+/]{123}=$/);
const wrap = z.strictObject({ box, hash });
export const attemptSchema = z.strictObject({
  revision: z.int().positive(),
  method: methodSchema,
  proof,
});
export type AttemptResult =
  { box: string } | { error: "disabled" | "wait" | "invalid" };
export const maxWords = 8;
export const enrollment = z.strictObject({
  salt: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
  variants: z.array(wrap.extend({ proof })).min(1).max(maxWords),
});
export type Enrollment = z.infer<typeof enrollment>;
const one = enrollment.refine((x) => x.variants.length === 1);
const base = { revision: z.int().nonnegative(), password: one };
export const configSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.enum(["create", "key"]),
    recovery: wrap,
  }),
  z.strictObject({
    ...base,
    action: z.enum([
      "password",
      "enable",
      "reset-key",
      "reset-word",
      "reset-question",
    ]),
  }),
  z.strictObject({ ...base, action: z.literal("question"), method: one }),
  z.strictObject({ ...base, action: z.literal("word"), method: enrollment }),
]);
export type Config = z.infer<typeof configSchema>;
