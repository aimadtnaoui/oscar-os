import type { Command } from "../../../shared/notifications";
import { activationFailure } from "./activationDiagnostic";
import { stopLocalPush } from "./local";
import { request } from "../access";

export async function notify<T = unknown>(
  cmd: Command,
  refreshStage?: "REFRESH",
): Promise<T> {
  const stage = cmd.action === "subscribe" ? "API" : refreshStage;
  const res = await request("notifications", cmd).catch((error) => {
    if (stage) throw activationFailure(stage, error);
    return null;
  });
  if (res?.status === 401) window.dispatchEvent(new Event("oscar-expired"));
  if (!res?.ok) {
    if (stage) throw activationFailure(stage, res);
    if (res?.status === 409)
      throw Error(
        cmd.action === "test"
          ? "تحقّق من تفعيل الإشعارات وجدّد اشتراك هذا الجهاز."
          : "تغيّرت البيانات. أغلق الإعدادات وافتحها مجددًا.",
      );
    if (res?.status === 422) throw Error("اختر موعدًا قادمًا بتوقيت المغرب.");
    if (res?.status === 429) throw Error("انتظر دقيقة قبل إعادة التجربة.");
    if (res?.status === 410) {
      if (cmd.action === "test") await stopLocalPush(cmd.device);
      throw Error("انتهى اشتراك هذا الجهاز. فعّله مجددًا.");
    }
    if (cmd.action === "test")
      throw Error("تعذّر الاتصال بخدمة الإشعارات. تحقّق من الإعدادات والاتصال.");
    throw Error("تعذّر تحديث الإشعارات. تحقّق من الاتصال وأعد المحاولة.");
  }
  if (stage)
    return res.json().catch((error) => {
      throw activationFailure(stage, error);
    });
  return res.json();
}

const date = new Intl.DateTimeFormat("ar-MA-u-nu-latn", {
  timeZone: "Africa/Casablanca",
  dateStyle: "medium",
  timeStyle: "short",
  hourCycle: "h23",
});
export const localTime = (ms: number) => date.format(ms);
export const message = (error: unknown) =>
  error instanceof Error ? error.message : "تعذّر إتمام الطلب.";
