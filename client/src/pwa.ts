/// <reference types="vite/client" />

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let promptEvent: InstallEvent | undefined;
let installed = false;
const display = window.matchMedia("(display-mode: standalone)");

export function registerWorker() {
  return navigator.serviceWorker.register("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  });
}

export function initializePwa() {
  // The event can arrive on the login screen, long before settings opens.
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    promptEvent = event as InstallEvent;
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    promptEvent = undefined;
  });
  if (
    import.meta.env.PROD &&
    "serviceWorker" in navigator &&
    window.isSecureContext
  ) {
    // The browser checks the script again on navigation. Never reload a live form.
    void registerWorker().catch(() => {
      // Browsers that disable service workers can still use the website.
    });
  }
}

export function hideInstall() {
  return (
    installed ||
    display.matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
export function onDisplayChange(update: () => void) {
  display.addEventListener("change", update);
  window.addEventListener("appinstalled", update);
  return () => {
    display.removeEventListener("change", update);
    window.removeEventListener("appinstalled", update);
  };
}

export async function offerInstall() {
  const event = promptEvent;
  if (!event) return "manual";
  promptEvent = undefined;
  try {
    await event.prompt();
    return (await event.userChoice).outcome;
  } catch {
    return "manual";
  }
}

export function instructions(ua: string, touchPoints: number) {
  const mac = /Macintosh/.test(ua);
  const safari =
    /Safari\//.test(ua) && !/(Chrome|CriOS|EdgiOS|FxiOS|OPiOS)\//.test(ua);
  if (/iPhone|iPad|iPod/.test(ua) || (mac && touchPoints > 1))
    return (
      (safari ? "" : "افتح الموقع في Safari. ") +
      "اضغط على «مشاركة»، ثم «إضافة إلى الشاشة الرئيسية». فعّل «فتح كتطبيق ويب» إن ظهر، ثم اختر «إضافة»."
    );
  if (/Android/.test(ua))
    return "افتح الموقع في Chrome، ومن القائمة اختر «إضافة إلى الشاشة الرئيسية» ثم «تثبيت».";
  if (mac && safari)
    return "من قائمة «ملف» في Safari اختر «إضافة إلى شريط Dock» ثم «إضافة». إذا لم يظهر الخيار، جرّب Chrome.";
  if (/Edg\//.test(ua))
    return "من قائمة Edge اختر «التطبيقات» ثم «تثبيت هذا الموقع كتطبيق».";
  return "افتح الموقع في Chrome واضغط على أيقونة التثبيت في شريط العنوان، أو اختر «تثبيت OSCAR OS» من قائمة «البث والحفظ والمشاركة».";
}
