import { useState, useSyncExternalStore } from "react";
import { Download, ChevronDown } from "lucide-react";
import {
  hideInstall,
  instructions,
  offerInstall,
  onDisplayChange,
} from "./pwa";

export function InstallApp() {
  const hidden = useSyncExternalStore(onDisplayChange, hideInstall);
  const [state, setState] = useState<"idle" | "busy" | "manual" | "accepted">(
    "idle",
  );
  if (hidden || state === "accepted") return null;
  const open = state === "manual";
  async function install() {
    if (open) {
      setState("idle");
      return;
    }
    setState("busy");
    const result = await offerInstall();
    setState(result === "dismissed" ? "idle" : result);
  }
  return (
    <div className="install-app">
      <button
        type="button"
        onClick={install}
        disabled={state === "busy"}
        aria-expanded={open}
        aria-controls="install-guide"
      >
        <Download size={18} aria-hidden />
        تثبيت التطبيق
        <ChevronDown size={16} aria-hidden />
      </button>
      <p id="install-guide" hidden={!open}>
        {instructions(navigator.userAgent, navigator.maxTouchPoints)}
      </p>
    </div>
  );
}
