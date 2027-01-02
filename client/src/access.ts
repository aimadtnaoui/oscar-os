import { general, Blocked, conflict } from "./history/engine";
import { stopLocalPush } from "./notifications/local";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  workspace,
  type Settings,
  type NewYear,
  type Workspace,
} from "../../shared/workspace";

import type { AuthMode } from "../../shared/auth";
const blankMode: AuthMode = {
  pin: false,
  ready: false,
  minutes: 2,
  device: "",
  trusted: false,
};
function readMode(r: Response): AuthMode {
  const raw = r.headers.get("X-Oscar-Access");
  return raw ? JSON.parse(raw) : blankMode;
}
export function waitMessage(response: Response) {
  const seconds = Number(response.headers.get("Retry-After"));
  return seconds > 0
    ? "محاولات متكررة. أعد المحاولة بعد " + seconds + " ثانية."
    : "محاولات متكررة. أعد المحاولة بعد قليل.";
}
// Keep only a fail-closed marker on disk, never the cookie or a secret.
const marker = "oscar-lock-pending";
function pendingLock() {
  try {
    return localStorage.getItem(marker);
  } catch {
    return null;
  }
}
function rememberLock(device: string) {
  try {
    if (device) localStorage.setItem(marker, device);
    else localStorage.removeItem(marker);
  } catch {
    /* Server lease still expires. */
  }
}
async function presence(action: "lock" | "pause" | "pulse", device: string) {
  return fetch("/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Oscar": "1" },
    body: JSON.stringify({ action, device }),
    keepalive: action !== "pulse",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
}
import { memoryHeaders } from "./vault/lease";
export async function request(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  return fetch("/api/" + path, {
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
      : AbortSignal.timeout(12000),
    ...(body === undefined
      ? {}
      : {
          method: path === "settings" ? "PUT" : "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Oscar": "1",
            ...(path === "search" ? memoryHeaders() : {}),
            ...(path === "annual" || path === "discipline"
              ? { "X-Oscar-History": "1" }
              : {}),
          },
          body: JSON.stringify(body),
        }),
  });
}

export function useAccess() {
  const [data, setData] = useState<Workspace | null>(null);
  const [mode, setMode] = useState<AuthMode>(blankMode);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const serial = useRef(0);
  const writing = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);

  const lock = useCallback((device: string) => {
    serial.current++;
    rememberLock(device);
    setData(null);
    setLoading(false);
    setError("");
    channel.current?.postMessage("locked");
    void presence("lock", device)
      .then((r) => {
        if (r.ok && pendingLock() === device) rememberLock("");
      })
      .catch(() =>
        setError(
          "تم القفل محلياً. تعذّر تأكيد القفل على الخادم حتى عودة الاتصال.",
        ),
      );
  }, []);
  const refresh = useCallback(async () => {
    if (writing.current) return;
    const id = ++serial.current;
    try {
      const locked = pendingLock();
      if (locked) {
        const r = await presence("lock", locked);
        if (!r.ok && r.status !== 401) throw Error();
        if (pendingLock() === locked) rememberLock("");
      }
      const response = await request("session");
      if (!response.ok) throw new Error();
      const next = workspace.nullable().parse(await response.json());
      if (id === serial.current) {
        setMode(readMode(response));
        setData(next);
        if (!document.hidden || !next)
          document.documentElement.removeAttribute("data-private-hidden");
        setError("");
      }
    } catch {
      if (
        id === serial.current &&
        document.documentElement.hasAttribute("data-private-hidden")
      ) {
        setData(null);
        document.documentElement.removeAttribute("data-private-hidden");
      }
      if (id === serial.current)
        setError("تعذّر التحقق من الجلسة. تحقّق من الاتصال وأعد المحاولة.");
    } finally {
      if (id === serial.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const onShow = () => {
      if (!document.hidden) void refresh();
    };
    if ("BroadcastChannel" in window) {
      channel.current = new BroadcastChannel("oscar-access");
      channel.current.onmessage = (event) => {
        if (
          event.data === "locked" ||
          event.data === "logout" ||
          event.data === "auth-rotated"
        ) {
          serial.current++;
          setData(null);
          setLoading(false);
          if (event.data === "locked") return;
        }
        onShow();
      };
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) onShow();
    };
    window.addEventListener("online", onShow);
    window.addEventListener("oscar-expired", onShow);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", onShow);
    const initial = window.setTimeout(refresh, 0);
    return () => {
      window.clearTimeout(initial);
      channel.current?.close();
      window.removeEventListener("online", onShow);
      window.removeEventListener("oscar-expired", onShow);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [refresh]);

  const connected = !!data;
  useEffect(() => {
    if (!connected || !mode.pin || !mode.device) return;
    const minutes = mode.minutes,
      device = mode.device;
    let live = true,
      active = false;
    const pulse = async () => {
      if (document.hidden || active || pendingLock()) return;
      active = true;
      try {
        const r = await presence("pulse", device);
        if (!live) return;
        if (r.status === 401) {
          setData(null);
          void refresh();
          return;
        }
        if (!r.ok) return;
        const { remainingMs, minutes: current } = await r.json();
        if (live && current !== minutes)
          setMode((prev) => ({ ...prev, minutes: current }));
        if (live && !document.hidden)
          setData((prev) => prev && { ...prev, remainingMs });
      } catch {
        /* A failed renewal never extends the deadline. */
      } finally {
        active = false;
      }
    };
    const interval = setInterval(pulse, 20000);
    let away = false;
    const leave = () => {
      if (away || minutes === -1) return;
      away = true;
      document.documentElement.setAttribute("data-private-hidden", "");
      if (minutes === 0) lock(device);
      else
        void presence("pause", device)
          .then(async (r) => {
            if (!live || !away) return;
            if (r.status === 401 || r.status === 204) {
              serial.current++;
              setData(null);
              return;
            }
            if (!r.ok) return;
            const { remainingMs } = await r.json();
            if (live && away)
              setData((prev) => prev && { ...prev, remainingMs });
          })
          .catch(() => {});
    };
    const show = () => {
      if (document.hidden) leave();
      else if (away) {
        away = false;
        void pulse();
      }
    };
    document.addEventListener("visibilitychange", show);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", show);
    return () => {
      live = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", show);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", show);
    };
  }, [connected, mode.device, mode.minutes, mode.pin, lock, refresh]);
  useEffect(() => {
    if (!data) {
      document.documentElement.removeAttribute("data-private-hidden");
      return;
    }
    const timer = setTimeout(() => {
      serial.current++;
      setData(null);
      setError("انتهت الجلسة. سجّل الدخول من جديد.");
    }, data.remainingMs);
    return () => clearTimeout(timer);
  }, [data]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);

  async function submit(
    path: "login" | "logout" | "settings" | "years",
    body: unknown,
  ) {
    if (writing.current) return;
    const finish = path === "settings" ? general.begin() : undefined;
    writing.current = true;
    const submission = ++serial.current;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const response = await request(path, body);
      if (submission !== serial.current) return;
      if (response.status === 401) {
        setData(null);
        setError(
          path === "login"
            ? mode.pin
              ? "رمز الدخول غير صحيح."
              : "كلمة المرور غير صحيحة."
            : "انتهت الجلسة. سجّل الدخول من جديد.",
        );
        return;
      }
      if (response.status === 429) {
        setError(waitMessage(response));
        return;
      }
      if (response.status === 503 && path === "login") {
        setError("تعذّر التحقق من بيانات الدخول على الخادم.");
        return;
      }
      if (response.status === 409) {
        const latest = await request("session");
        if (!latest.ok) throw new Error();
        const current = workspace.nullable().parse(await latest.json());
        if (submission !== serial.current) return;
        setData(current);
        setError(
          "تغيّرت الإعدادات على جهاز آخر. راجع القيم الجديدة وأعد المحاولة.",
        );
        return;
      }
      if (!response.ok) throw new Error();
      const next =
        path === "logout" ? null : workspace.parse(await response.json());
      if (submission !== serial.current) return;
      if (path === "login") {
        setMode(readMode(response));
        rememberLock("");
      }
      setData(next);
      if (next && data && (path === "settings" || path === "years")) {
        const old = data.settings,
          current = next.settings;
        if (current.activeYear !== old.activeYear)
          general.advance("settings", old.revision, current.revision);
        else
          finish?.({
            scope: "settings",
            before: old.revision,
            after: current.revision,
            async run(redo, revision) {
              const session = workspace.parse(
                await (await request("session")).json(),
              );
              const result = await request("settings", {
                ...(redo ? current : old),
                revision,
                activeYear: session.settings.activeYear,
              });
              if (result.status === 409) throw new Blocked(conflict);
              if (!result.ok) throw Error();
              return workspace.parse(await result.json()).settings.revision;
            },
          });
      }
      if (path === "logout") {
        setMode((prev) => ({ ...prev, trusted: false, device: "" }));
        void stopLocalPush();
      }
      if (path === "years" || path === "settings") setSaved(true);
      channel.current?.postMessage(path === "logout" ? "logout" : "refresh");
      return true;
    } catch {
      if (submission !== serial.current) return;
      setError(
        path === "login"
          ? "تعذّر تسجيل الدخول. تحقّق من الاتصال وحاول مجددًا."
          : path === "logout"
            ? "تعذّر تأكيد الخروج. أعد المحاولة."
            : "لم يتأكد الحفظ. تحقّق من الاتصال وأعد المحاولة.",
      );
    } finally {
      finish?.();
      writing.current = false;
      setBusy(false);
      if (
        !document.hidden &&
        document.documentElement.hasAttribute("data-private-hidden")
      )
        void refresh();
    }
  }

  return {
    data,
    refresh,
    loading,
    busy,
    saved,
    error,
    mode,
    lock: () => lock(mode.device),
    async securityChanged() {
      channel.current?.postMessage("auth-rotated");
      await refresh();
    },
    login: (password: string, trust = false) =>
      submit("login", { password, trust }),
    logout: () => submit("logout", {}),
    save: (change: Settings | NewYear) =>
      submit("year" in change ? "years" : "settings", change),
  };
}
export type Access = ReturnType<typeof useAccess>;
