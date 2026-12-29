// Temporary until the Android activation failure is identified and fixed.
// Never interpolate a raw exception, message, response body or subscription.
const stages = {
  PERMISSION: "طلب إذن الإشعارات",
  DENIED: "رفض إذن الإشعارات",
  DEFAULT: "لم يُمنح إذن الإشعارات",
  SW: "قراءة تسجيل Service Worker",
  MISSING: "لم يُعثر على تسجيل Service Worker",
  INACTIVE: "لا يوجد Service Worker نشط",
  VAPID: "تحويل مفتاح VAPID العام",
  LOOKUP: "قراءة الاشتراك الحالي",
  UNSUB: "إلغاء الاشتراك السابق",
  SUB: "إنشاء الاشتراك عبر PushManager",
  DATA: "تجهيز بيانات الاشتراك",
  API: "تسجيل الجهاز على الخادم",
  REFRESH: "تحديث قائمة الأجهزة بعد التسجيل",
};
export type ActivationStage = keyof typeof stages;

const safeNames = new Set([
  "AbortError",
  "DataError",
  "Error",
  "InvalidAccessError",
  "InvalidCharacterError",
  "InvalidStateError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotSupportedError",
  "OperationError",
  "QuotaExceededError",
  "RangeError",
  "SecurityError",
  "SyntaxError",
  "TimeoutError",
  "TypeError",
  "UnknownError",
]);

export function activationFailure(stage: ActivationStage, cause: unknown) {
  let name = "UnknownError";
  if (stage === "MISSING") name = "RegistrationMissing";
  else if (stage === "INACTIVE") name = "WorkerInactive";
  else if (stage === "DENIED") name = "PermissionDenied";
  else if (stage === "DEFAULT") name = "PermissionDefault";
  else if (cause instanceof Response)
    name = "HTTPError (HTTP " + cause.status + ")";
  else if (cause instanceof Error || cause instanceof DOMException) {
    const candidate = cause.name;
    if (safeNames.has(candidate)) name = candidate;
  }
  return Error(
    `تعذّر إتمام الخطوة «${stages[stage]}» · \u2066PUSH-${stage} · ${name}\u2069`,
  );
}
