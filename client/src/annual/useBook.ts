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
        setBook(bookSchema.parse(await response.json()));
        setStale(false);
        if (change) {
          setSaved(true);
          channel.current?.postMessage(year);
        }
        return true;
      } catch {
        setError("تعذّر تأكيد حالة السجل. حدّث البيانات قبل متابعة العمل.");
        setStale(true);
        return false;
      } finally {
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
        if (e.data === year) setStale(true);
      };
    }
    return () => {
      clearTimeout(timer);
      channel.current?.close();
      channel.current = null;
    };
  }, [year, sync]);
  useEffect(() => {
    if (!book?.refreshMs) return;
    const timer = setTimeout(() => void sync(), book.refreshMs);
    return () => clearTimeout(timer);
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
