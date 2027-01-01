import { grantHeader } from "../../../shared/moments";
import type { Timeline } from "../history/engine";

let active: { grant: string; timeline: Timeline } | undefined;
export const memory = () => active;
export const memoryHeaders = (): Record<string, string> =>
  active ? { [grantHeader]: active.grant } : {};
export const gatePath = "/api/vault/moments-lock";
export function postGate(body: unknown, grant?: string) {
  return fetch(gatePath, {
    method: "POST",
    cache: "no-store",
    keepalive: !!grant,
    signal: AbortSignal.timeout(12000),
    headers: {
      "Content-Type": "application/json",
      "X-Oscar": "1",
      ...(grant ? { [grantHeader]: grant } : {}),
    },
    body: JSON.stringify(body),
  });
}
export function revoke(grant: string) {
  if (active?.grant === grant) {
    const { timeline } = active;
    // The next tab can start fetching in the very same React commit.
    active = undefined;
    timeline.clear();
    window.dispatchEvent(new Event("moments-locked"));
  }
  // Defer only the remote revocation for a synchronous StrictMode remount.
  queueMicrotask(() => {
    if (active?.grant !== grant)
      void postGate({ action: "lock" }, grant).catch(() => {
        /* The short lease also expires server-side. */
      });
  });
}
export function activate(grant: string, timeline: Timeline, lock: () => void) {
  const session = { grant, timeline };
  active = session;
  const channel =
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel("oscar-moments");
  const check = async () => {
    try {
      const response = await postGate({ action: "renew" }, grant);
      if (!response.ok && active?.grant === grant) lock();
    } catch {
      if (active?.grant === grant) lock();
    }
  };
  const timer = window.setInterval(() => void check(), 55000);
  const hide = () => {
    if (active?.grant === grant) revoke(grant);
    lock();
  };
  window.addEventListener("pagehide", hide);
  const events = ["moments-denied", "oscar-expired"];
  for (const e of events) window.addEventListener(e, lock);
  window.addEventListener("focus", check);
  channel?.addEventListener("message", lock);
  return () => {
    clearInterval(timer);
    for (const e of events) window.removeEventListener(e, lock);
    window.removeEventListener("focus", check);
    channel?.close();
    window.removeEventListener("pagehide", hide);
    if (active === session) revoke(grant);
  };
}
