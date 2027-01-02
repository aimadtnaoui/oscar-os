import { createSubscription } from "./registration";
import { stopLocalPush } from "./local";
import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import type { Configuration } from "../../../shared/notifications";
import { localTime, notify } from "./api";
const ios =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const standalone = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone;
const supported = () =>
  window.isSecureContext &&
  "Notification" in window &&
  "PushManager" in window &&
  "serviceWorker" in navigator;

async function subscribe(publicKey: string) {
  const subscription = await createSubscription(publicKey);
  const ua = navigator.userAgent;
  const platform = ios
    ? "iPhone / iPad"
    : /Android/.test(ua)
      ? "Android"
      : /Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : "حاسوب";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox/.test(ua)
      ? "Firefox"
      : /Chrome/.test(ua)
        ? "Chrome"
        : /Safari/.test(ua)
          ? "Safari"
          : "متصفح";
  return notify<{ registered: string }>({
    action: "subscribe",
    label: platform + " · " + browser,
    subscription,
  });
}
export type Run = (
  work: () => Promise<unknown>,
  success: string,
  refreshStage?: "REFRESH",
) => Promise<void>;
export function Devices({ data, run }: { data: Configuration; run: Run }) {
  const [permission, change] = useState(() =>
    supported() ? Notification.permission : "unsupported",
  );
  useEffect(() => {
    const refresh = () => {
      if (supported()) change(Notification.permission);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const needsHome = ios && !standalone();
  const current = data.devices.find((d) => d.current);
  return (
    <section>
      <h3>إشعارات الجهاز</h3>
      <p>
        {!window.isSecureContext
          ? "افتح الموقع عبر اتصال HTTPS آمن لتفعيل الإشعارات."
          : needsHome
            ? "على iPhone وiPad أضف التطبيق من «مشاركة» في Safari إلى الشاشة الرئيسية، ثم افتحه منها على iOS 16.4 أو أحدث."
            : permission === "unsupported"
              ? "هذا المتصفح لا يدعم الإشعارات. جرّب Chrome أو Edge أو Safari حديثًا."
              : permission === "denied"
                ? ios
                  ? "الإذن محظور. فعّل إشعارات OSCAR OS من إعدادات الجهاز."
                  : "الإذن محظور. اسمح بالإشعارات من أذونات الموقع في المتصفح."
                : permission === "granted"
                  ? "الإذن ممنوح. تظهر رسائل عامة فقط على شاشة القفل."
                  : "لم يُطلب الإذن بعد. يمكنك استخدام المركز دون إشعارات الجهاز."}
      </p>
      {!data.publicKey ? (
        <p>إرسال الإشعارات إلى الأجهزة غير مهيّأ على الخادم.</p>
      ) : (
        !needsHome &&
        supported() &&
        permission !== "denied" && (
          <div className="notice-actions">
            <button
              type="button"
              onClick={() =>
                void run(
                  async () => {
                    try {
                      return await subscribe(data.publicKey!);
                    } finally {
                      change(Notification.permission);
                    }
                  },
                  "تم تفعيل هذا الجهاز.",
                  "REFRESH",
                )
              }
            >
              <Smartphone size={16} />
              {current ? "تجديد اشتراك هذا الجهاز" : "تفعيل هذا الجهاز"}
            </button>
            {current && (
              <>
                <button
                  type="button"
                  disabled={!data.preferences.enabled}
                  onClick={() =>
                    void run(
                      () => notify({ action: "test", device: current.id }),
                      "قبلت خدمة الإرسال الطلب التجريبي. تحقّق من جهازك.",
                    )
                  }
                >
                  إرسال إشعار تجريبي
                </button>
                <button
                  type="button"
                  disabled={!data.preferences.enabled}
                  onClick={() =>
                    void run(
                      () =>
                        notify({
                          action: "test",
                          device: current.id,
                          delay: 30,
                        }),
                      "تم طلب الاختبار بعد 30 ثانية. أغلق التطبيق واقفل الشاشة دون تسجيل الخروج.",
                    )
                  }
                >
                  اختبار بعد 30 ثانية
                </button>
              </>
            )}
          </div>
        )
      )}
      {data.devices.map((d) => (
        <div className="notice-row" key={d.id}>
          <span>
            {d.label} {d.current && " · هذا الجهاز"}
            <small>{localTime(d.registered)}</small>
          </span>
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                await notify({ action: "revoke", device: d.id });
                if (d.current) await stopLocalPush(d.id);
              }, "تم إلغاء الاشتراك.")
            }
          >
            إلغاء الاشتراك
          </button>
        </div>
      ))}
    </section>
  );
}
