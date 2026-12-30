import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { Undo2, Redo2 } from "lucide-react";
import { general, Timeline } from "./engine";
import "./history.css";

let active = general;
const listeners = new Set<() => void>();
function activate(t: Timeline) {
  active = t;
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function usePrivateTimeline(signal: AbortSignal, authorization: string) {
  const [stack] = useState(() => new Timeline());
  useLayoutEffect(() => {
    if (signal.aborted) return;
    const release = () => {
      stack.clear();
      if (active === stack) activate(general);
    };
    activate(stack);
    signal.addEventListener("abort", release, { once: true });
    return () => {
      signal.removeEventListener("abort", release);
      release();
    };
  }, [stack, signal, authorization]);
  return stack;
}
export function useTimeline() {
  const stack = useSyncExternalStore(subscribe, () => active);
  useSyncExternalStore(stack.subscribe, stack.snapshot);
  return stack;
}
export function useHold(hold: boolean, stack = general) {
  useLayoutEffect(() => {
    if (hold) {
      const finish = stack.begin();
      return () => finish();
    }
  }, [stack, hold]);
}
export function Arrows({
  stack,
  disabled,
  done,
}: {
  stack: Timeline;
  disabled: boolean;
  done: (scope: string) => void;
}) {
  return (
    <div className="undo-pair">
      {[false, true].map((redo) => {
        const label = redo ? "إعادة التنفيذ" : "تراجع",
          Icon = redo ? Redo2 : Undo2;
        return (
          <button
            key={label}
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled || !stack.available(redo)}
            onClick={async () => {
              const scope = await stack.apply(redo);
              if (scope && stack === general) done(scope);
            }}
          >
            <Icon size={18} />
          </button>
        );
      })}
    </div>
  );
}
