import { z } from "zod";

// Canonical signed integer strings at JSON boundaries. Never coerce through Number.
export const centimes = z
  .string()
  .max(20)
  .regex(/^(0|-?[1-9]\d*)$/)
  .transform(BigInt)
  .pipe(z.int64());
