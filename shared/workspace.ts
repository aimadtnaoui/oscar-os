import { z } from "zod";

export const firstYear = 2027;
const year = z.int().min(firstYear).max(9999);
const revision = z.int().positive();
export const preferences = z.strictObject({
  activeYear: year,
  timeZone: z.string().min(1).max(80),
  currency: z.string().regex(/^[A-Z]{3}$/),
  hourCycle: z.union([z.literal(12), z.literal(24)]),
  revision,
});
export const addYear = z.strictObject({ year, revision });
export const workspace = z.strictObject({
  settings: preferences,
  years: z.array(year).nonempty(),
  remainingMs: z.int().positive(),
});
export type Workspace = z.infer<typeof workspace>;
export type Settings = z.infer<typeof preferences>;
export type NewYear = z.infer<typeof addYear>;
