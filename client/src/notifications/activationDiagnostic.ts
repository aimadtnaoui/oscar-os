// Temporary until the Android activation failure is identified and fixed.
// Never interpolate a raw exception, message, response body or subscription.
const stages = {
  PERMISSION: "طلب إذن الإشعارات",
  DENIED: "رفض إذن الإشعارات",
  DEFAULT: "لم يُمنح إذن الإشعارات",
  SW: "تسجيل Service Worker",
  SCOPE: "التحقق من نطاق التطبيق وعامل الخدمة",
  BUSY: "يوجد تفعيل جارٍ في نافذة أخرى",
  OFFLINE: "الاتصال بالإنترنت",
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

// Chromium groups different registration failures under AbortError.
// Classify locally. Never send the exception to analytics or echo arbitrary text.
const reasons = {
  NETWORK: "تعذّر اتصال المتصفح بخدمة الدفع. جرّب شبكة أخرى.",
  SERVICE:
    "أبلغ المتصفح عن عطل في خدمة الدفع. في Chrome على Android تحقّق من تحديث Chrome وخدمات Google Play وجرّب شبكة أخرى.",
  STORAGE:
    "تعذّر على المتصفح حفظ الاشتراك. تحقّق من مساحة الجهاز وإعدادات تخزين الموقع.",
  LIMIT: "بلغ المتصفح حدّ الاشتراكات المتاحة.",
  WORKER: "لم يجد المتصفح عامل الخدمة عند التسجيل.",
  KEY: "تعذّر على المتصفح تجهيز مفتاح الاشتراك.",
  CONFLICT: "يوجد اشتراك مختلف لهذا الموقع في المتصفح.",
  UNKNOWN:
    "لم يحدّد المتصفح السبب. جرّب شبكة أخرى، ثم أعد المحاولة من المتصفح العادي.",
};

export function registrationReason(error: unknown): keyof typeof reasons {
  if (!(error instanceof DOMException || error instanceof Error))
    return "UNKNOWN";
  if (error.name === "NetworkError") return "NETWORK";
  const message = error.message;
  if (/could not connect to push server/i.test(message)) return "NETWORK";
  if (/push service (error|not available)/i.test(message)) return "SERVICE";
  if (/storage (error|corrupt)/i.test(message)) return "STORAGE";
  if (/registration limit/i.test(message)) return "LIMIT";
  if (/no (active )?service worker/i.test(message)) return "WORKER";
  if (
    /could not retrieve the public key|missing applicationServerKey/i.test(
      message,
    )
  )
    return "KEY";
  if (/different applicationServerKey/i.test(message)) return "CONFLICT";
  return "UNKNOWN";
}

export class ActivationError extends Error {}

export function activationFailure(stage: ActivationStage, cause: unknown) {
  let name = "UnknownError";
  if (stage === "MISSING") name = "RegistrationMissing";
  else if (stage === "SCOPE") name = "WorkerScopeMismatch";
  else if (stage === "INACTIVE") name = "WorkerInactive";
  else if (stage === "DENIED") name = "PermissionDenied";
  else if (stage === "DEFAULT") name = "PermissionDefault";
  else if (cause instanceof Response)
    name = "HTTPError (HTTP " + cause.status + ")";
  else if (cause instanceof Error || cause instanceof DOMException) {
    const candidate = cause.name;
    if (safeNames.has(candidate)) name = candidate;
  }
  const reason =
    stage === "SUB" &&
    (name === "AbortError" ||
      name === "NetworkError" ||
      name === "InvalidStateError")
      ? registrationReason(cause)
      : undefined;
  const hint = reason ? " · " + reason + " — " + reasons[reason] : "";
  return new ActivationError(
    `تعذّر إتمام الخطوة «${stages[stage]}» · \u2066PUSH-${stage} · ${name}\u2069${hint}`,
  );
}
