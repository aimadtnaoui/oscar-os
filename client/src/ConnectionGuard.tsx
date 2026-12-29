import { useEffect, useRef, useSyncExternalStore } from "react";
import { WifiOff } from "lucide-react";

function subscribe(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}
export const useOnline = () =>
  useSyncExternalStore(subscribe, () => navigator.onLine);

// A top-layer modal also suspends open editors without discarding their drafts.
export function ConnectionGuard() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="offline-title"
      onCancel={(e) => e.preventDefault()}
    >
      <div className="dialog-header">
        <WifiOff size={20} aria-hidden />
        <h2 id="offline-title">انقطع الاتصال بالإنترنت</h2>
      </div>
      <p role="status">
        التعديل والحفظ متوقفان حتى عودة الاتصال. اترك الصفحة مفتوحة لتجنّب فقدان
        التعديلات غير المحفوظة.
      </p>
    </dialog>
  );
}
