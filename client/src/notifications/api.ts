import type { Command } from "../../../shared/notifications";
import { request } from "../access";

export async function notify<T = unknown>(cmd: Command): Promise<T> {
  const res = await request("notifications", cmd).catch(() => null);
  if (res?.status === 401) window.dispatchEvent(new Event("oscar-expired"));
  if (!res?.ok) {
    if (res?.status === 409)
      throw Error("تغيّرت البيانات. أغلق الإعدادات وافتحها مجددًا.");
    if (res?.status === 422) throw Error("اختر موعدًا قادمًا بتوقيت المغرب.");
    if (res?.status === 429) throw Error("انتظر دقيقة قبل إعادة التجربة.");
    if (res?.status === 410)
      throw Error("انتهى اشتراك هذا الجهاز. فعّله مجددًا.");
    if (cmd.action === "subscribe" || cmd.action === "test")
      throw Error("تعذّر الاتصال بخدمة الإشعارات. تحقّق من الإعدادات والاتصال.");
    throw Error("تعذّر تحديث الإشعارات. تحقّق من الاتصال وأعد المحاولة.");
  }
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
