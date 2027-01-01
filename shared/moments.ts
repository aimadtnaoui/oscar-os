import { z } from "zod";
import { pin } from "./auth.js";
export const grantHeader = "X-Oscar-Moments";
export const momentsAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["lock", "renew"]) }),
  z.strictObject({ action: z.literal("open"), pin }),
  z.strictObject({
    action: z.literal("change"),
    current: pin,
    pin,
    confirm: pin,
  }),
  z.strictObject({
    action: z.enum(["setup", "reset"]),
    current: z.string().min(1).max(256),
    pin,
    confirm: pin,
  }),
]);
