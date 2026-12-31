import { general } from "../history/engine";
import { replay } from "../history/request";
import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../access";
import {
  bookSchema,
  type Book,
  type Change,
} from "../../../shared/annual/model";
export function useBook(year: number, refresh: () => Promise<void>) {
  const [book, setBook] = useState<Book>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [stale, setStale] = useState(false);
  const lock = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const sync = useCallback(
    async (change?: Change, revision?: number) => {
      if (lock.current) return false;
      const finish = change ? general.begin() : undefined;
      lock.current = true;
      setBusy(true);
      setError("");
      setSaved(false);
      try {
        const id = crypto.randomUUID();
        const cmd =
          change && "jpeg" in change && change.jpeg
            ? { ...change, put: { ...change.put, photo: id } }
            : change;
        const response = await request(
          "annual",
          change ? { year, request: id, revision, ...cmd } : { year },
        );
        if (response.status === 401) {
          await refresh();
          return false;
        }
        if (response.status === 409) {
          setStale(true);
          if ((await response.json()).error.code === "year") await refresh();
          return false;
        }
        if (response.status === 422) {
          setError((await response.json()).message);
          return false;
        }
        if (response.status === 400) {
          setError("راجع الحقول والتواريخ والروابط ثم حاول مجددًا.");
          return false;
        }
        if (!response.ok) throw new Error();
        const current = bookSchema.parse(await response.json());
        // A background read must not silently rebase an open form onto
        // someone else's newer revision. Only an explicit reload closes it.
        if (
          !change &&
          revision !== undefined &&
          revision !== current.revision
        ) {
          setStale(true);
          return false;
        }
        if (change && current.receipt) {
          const { before, after, signature } = current.receipt;
          finish?.({
            scope: "annual",
            before,
            after,
            async run(redo, revision, request) {
              return (
                await replay<{ receipt: { after: number } }>("annual", {
                  year,
                  revision,
                  request,
                  reverse: after,
                  signature,
                  redo,
                })
              ).receipt.after;
            },
          });
        }
        setBook(current);
        setStale(false);
        if (change) {
          window.dispatchEvent(new Event("oscar-achievements"));
          setSaved(true);
          if (channel.current) channel.current.postMessage(year);
          else if ("BroadcastChannel" in window) {
            // The user may have navigated away while the write was committing.
            const notice = new BroadcastChannel("oscar-annual");
            notice.postMessage(year);
            notice.close();
          }
        }
        return true;
      } catch {
        setError("تعذّر تأكيد حالة السجل. حدّث البيانات قبل متابعة العمل.");
        setStale(true);
        return false;
      } finally {
        finish?.();
        lock.current = false;
        setBusy(false);
      }
    },
    [year, refresh],
  );
  useEffect(() => {
    const timer = setTimeout(() => void sync(), 0);
    if ("BroadcastChannel" in window) {
      const c = new BroadcastChannel("oscar-annual");
      channel.current = c;
      c.onmessage = (e) => {
        if (e.data === year || e.data === "all") setStale(true);
      };
    }
    return () => {
      clearTimeout(timer);
      channel.current?.close();
      channel.current = null;
    };
  }, [year, sync]);
  useEffect(() => {
    if (!book) return;
    const update = () => {
      if (!document.hidden) void sync(undefined, book.revision);
    };
    const timer = book.refreshMs
      ? setTimeout(update, book.refreshMs)
      : undefined;
    document.addEventListener("visibilitychange", update);
    window.addEventListener("online", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("online", update);
    };
  }, [book, sync]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3200);
    return () => clearTimeout(timer);
  }, [saved]);
  return {
    book,
    error,
    busy,
    saved,
    stale,
    clear: () => {
      setError("");
      setSaved(false);
    },
    reload: () => sync(),
    save: (change: Change) => sync(change, book!.revision),
  };
}
