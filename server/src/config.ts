import { z } from "zod";

const portSchema = z
  .string()
  .regex(/^[1-9]\d{0,4}$/)
  .transform(Number)
  .pipe(z.int().max(65535));

export function readPort(value: string | undefined) {
  const result = portSchema.safeParse(value ?? "3000");
  if (!result.success) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  return result.data;
}
