import { general } from "../history/engine";
import { replay } from "../history/request";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  snapshot,
  type Change,
  type Journal,
} from "../../../shared/discipline";
import { request } from "../access";

export function useJournal(year: number, refresh: () => Promise<void>) {
  const [data, setData] = useState<Journal>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const serial = useRef(0);
  const writing = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const sync = useCallback(
    async (write?: { current: Journal; change: Change }) => {
      if (writing.current) return false;
      const finish = write ? general.begin() : undefined;
      const id = ++serial.current;
      if (write) {
        writing.current = true;
        setBusy(true);
        setSaved(false);
        setError("");
      }
      try {
        let r = await request(
          "discipline",
          write
            ? {
                year,
                revision: write.current.revision,
                today: write.current.today,
                change: write.change,
              }
            : { year },
        );
        if (r.status === 401) {
          await refresh();
          return false;
        }
        if (r.status === 400) {
          setError("تحقّق من اسم العادة واليوم المحدّد.");
          return false;
        }
        const conflict = r.status === 409;
        if (conflict) {
          const { error } = await r.json();
          if (error.code === "DUPLICATE") {
            setError("توجد عادة بهذا الاسم.");
            return false;
          }
          if (error.code === "STALE_SETTINGS") {
            await refresh();
            return false;
          }
          r = await request("discipline", { year });
        }
        if (!r.ok) throw new Error();
        const latest = snapshot.parse(await r.json());
        if (write && !conflict) {
          const { receipt: reverse, today, revision: after } = latest;
          if (reverse)
            finish?.({
              scope: "habits",
              before: write.current.revision,
              after,
              async run(redo, revision) {
                return (
                  await replay<Journal>("discipline", {
                    year,
                    revision,
                    today,
                    reverse,
                    redo,
                  })
                ).revision;
              },
            });
          if (channel.current) channel.current.postMessage("change");
          else if ("BroadcastChannel" in window) {
            // A navigation may have unmounted the writer while the transaction committed.
            const notice = new BroadcastChannel("oscar-discipline");
            notice.postMessage("change");
            notice.close();
          }
        }
        if (id !== serial.current) return false;
        setData(latest);
        setOffline(false);
        setError("");
        if (conflict) {
          setError("تغيّر السجل أو بدأ يوم جديد. راجع التحديث ثم أعد المحاولة.");
          return false;
        }
        if (write) setSaved(true);
        return true;
      } catch {
        if (id === serial.current) {
          setOffline(true);
          setError("تعذّر التحقّق من السجل. حدّثه قبل المتابعة.");
        }
        return false;
      } finally {
        finish?.();
        if (write) {
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [year, refresh],
  );
  useEffect(() => {
    const update = () => {
      if (!document.hidden) void sync();
    };
    const initial = window.setTimeout(update, 0);
    if ("BroadcastChannel" in window) {
      channel.current = new BroadcastChannel("oscar-discipline");
      channel.current.onmessage = update;
    }
    window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(initial);

      channel.current?.close();
      channel.current = null;
      window.removeEventListener("online", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [sync]);
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => {
      if (!document.hidden) void sync();
    }, data.untilTomorrowMs);
    return () => clearTimeout(timer);
  }, [data, sync]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 2600);
    return () => clearTimeout(timer);
  }, [saved]);
  return {
    data,
    busy: busy || offline,
    saved,
    error,
    offline,
    clear: () => {
      if (!offline) setError("");
      setSaved(false);
    },
    retry: async () => {
      if (await sync()) setError("");
    },
    save: async (change: Change) =>
      data ? sync({ current: data, change }) : false,
  };
}
export type Log = ReturnType<typeof useJournal>;
