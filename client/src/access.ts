import { general, Blocked, conflict } from "./history/engine";
import { stopLocalPush } from "./notifications/local";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  workspace,
  type Settings,
  type NewYear,
  type Workspace,
} from "../../shared/workspace";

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
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const serial = useRef(0);
  const writing = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async () => {
    if (writing.current) return;
    const id = ++serial.current;
    try {
      const response = await request("session");
      if (!response.ok) throw new Error();
      const next = workspace.nullable().parse(await response.json());
      if (id === serial.current) {
        setData(next);
        setError("");
      }
    } catch {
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
      channel.current.onmessage = onShow;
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

  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => {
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
    serial.current++;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const response = await request(path, body);
      if (response.status === 401) {
        setData(null);
        setError(
          path === "login"
            ? "كلمة المرور غير صحيحة."
            : "انتهت الجلسة. سجّل الدخول من جديد.",
        );
        return;
      }
      if (response.status === 429) {
        setError("محاولات متكررة. أعد المحاولة بعد قليل.");
        return;
      }
      if (response.status === 409) {
        const latest = await request("session");
        if (!latest.ok) throw new Error();
        setData(workspace.nullable().parse(await latest.json()));
        setError(
          "تغيّرت الإعدادات على جهاز آخر. راجع القيم الجديدة وأعد المحاولة.",
        );
        return;
      }
      if (!response.ok) throw new Error();
      const next =
        path === "logout" ? null : workspace.parse(await response.json());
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
      if (path === "logout") void stopLocalPush();
      if (path === "years" || path === "settings") setSaved(true);
      channel.current?.postMessage(path === "logout" ? "logout" : "refresh");
      return true;
    } catch {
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
    }
  }

  return {
    data,
    refresh,
    loading,
    busy,
    saved,
    error,
    login: (password: string) => submit("login", { password }),
    logout: () => submit("logout", {}),
    save: (change: Settings | NewYear) =>
      submit("year" in change ? "years" : "settings", change),
  };
}
export type Access = ReturnType<typeof useAccess>;
