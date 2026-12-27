import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, ChevronDown, RefreshCw, X } from "lucide-react";
import { healthSchema } from "../../shared/health";

const labels = {
  checking: "جارٍ التحقق…",
  online: "النظام متصل",
  offline: "تعذّر الاتصال",
};

export function SystemStatus() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<keyof typeof labels>("checking");

  const refresh = useCallback(() => {
    setState("checking");
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(5000),
    ]);

    async function check() {
      try {
        const response = await fetch("/api/health", {
          signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Service unavailable");
        healthSchema.parse(await response.json());
        if (!controller.signal.aborted) setState("online");
      } catch {
        if (!controller.signal.aborted) setState("offline");
      }
    }

    void check();
    const timer = window.setTimeout(refresh, 60_000);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [attempt, refresh]);

  return (
    <div className="system" data-state={state}>
      <button
        className="indicator"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <span className="led" />
        {labels[state]}
        <ChevronDown size={15} aria-hidden />
      </button>

      <dialog ref={dialog} aria-labelledby="status-title">
        <div className="dialog-header">
          <Activity size={22} aria-hidden />
          <h2 id="status-title">حالة النظام</h2>
          <button
            className="close"
            aria-label="إغلاق"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <p role="status">
          <span className="led" />
          {labels[state]}
        </p>
        <p className="explanation">
          {state === "offline"
            ? "تعذّر الوصول إلى الخادم. تحقّق من اتصالك وأعد المحاولة."
            : "يتحقق التطبيق من الاتصال بالخادم تلقائيًا كل دقيقة."}
        </p>
        <button
          className="refresh"
          disabled={state === "checking"}
          onClick={refresh}
        >
          <RefreshCw size={17} aria-hidden /> إعادة الفحص
        </button>
      </dialog>
    </div>
  );
}
