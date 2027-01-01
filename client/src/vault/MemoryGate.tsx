import { useEffect, useRef, useState, type FormEvent } from "react";
import { BookLock, KeyRound } from "lucide-react";
import { Secret } from "../OwnerSecurity";
import { waitMessage } from "../access";
import { gatePath, postGate, revoke } from "./lease";
import "./private.css";

type Mode = "setup" | "open" | "change" | "reset";
export function MemoryGate({
  ownerPin,
  enter,
}: {
  ownerPin: boolean;
  enter?: (grant: string) => void;
}) {
  const [mode, set] = useState<Mode>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [saved, done] = useState(false),
    [retry, again] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(gatePath, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(12000),
          ]),
        });
        if (res.status === 401)
          window.dispatchEvent(new Event("oscar-expired"));
        if (!res.ok) throw Error();
        const { configured } = await res.json();
        if (!controller.signal.aborted)
          set(configured ? (enter ? "open" : "change") : "setup");
      } catch {
        if (!controller.signal.aborted) fail("تعذّر التحقق من حماية الذكريات.");
      }
    })();
    return () => {
      live.current = false;
      controller.abort();
    };
  }, [retry, enter]);
  const owner = mode === "setup" || mode === "reset";
  function switchTo(m: Mode) {
    set(m);
    fail("");
    done(false);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode || busy) return;
    const form = e.currentTarget;
    const data = Object.fromEntries(
      Array.from(new FormData(form), ([key, value]) => [
        key.replace(/^moments-/, ""),
        value,
      ]),
    );
    done(false);
    fail("");
    if (mode !== "open" && data.pin !== data.confirm)
      return fail("الرمزان غير متطابقين.");
    wait(true);
    try {
      const res = await postGate({ action: mode, ...data });
      if (res.status === 401) window.dispatchEvent(new Event("oscar-expired"));
      if (res.status === 409) {
        set(undefined);
        again((n) => n + 1);
        return;
      }
      if (res.status === 429) return fail(waitMessage(res));
      if (res.status === 403)
        return fail(
          owner
            ? "بيانات الدخول الرئيسية غير صحيحة."
            : "رمز الذكريات غير صحيح.",
        );
      if (!res.ok) throw Error();
      form.reset();
      if (mode === "open") {
        const { grant } = await res.json();
        if (live.current) enter?.(grant);
        else revoke(grant);
      } else {
        if (typeof BroadcastChannel !== "undefined") {
          const c = new BroadcastChannel("oscar-moments");
          c.postMessage("changed");
          c.close();
        }
        set(enter ? "open" : "change");
        done(true);
      }
    } catch {
      fail("تعذّر الاتصال بخدمة حماية الذكريات. حاول مجددًا.");
    } finally {
      wait(false);
    }
  }
  return (
    <section className={enter ? "memory-gate" : "memory-settings"}>
      {enter ? (
        <BookLock className="memory-mark" size={34} />
      ) : (
        <h2>الأمان والخصوصية</h2>
      )}
      <h3>
        {mode === "setup"
          ? "إعداد رمز الذكريات"
          : mode === "reset"
            ? "إعادة تعيين رمز الذكريات"
            : enter
              ? "ذكرياتي"
              : "تغيير رمز الذكريات"}
      </h3>
      {saved && <p role="status">تم حفظ رمز الذكريات.</p>}
      {!mode && !error && <p role="status">جارٍ التحقق…</p>}
      {mode && (
        <form key={mode} className="auth-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            {owner && (
              <Secret
                prefix="moments-"
                name="current"
                numeric={ownerPin}
                label={ownerPin ? "رمز الدخول الرئيسي" : "كلمة مرور الموقع"}
              />
            )}
            {mode === "change" && (
              <Secret
                prefix="moments-"
                name="current"
                numeric
                label="رمز الذكريات الحالي"
              />
            )}
            <Secret
              prefix="moments-"
              name="pin"
              numeric
              label={mode === "open" ? "رمز الذكريات" : "رمز الذكريات الجديد"}
            />
            {mode !== "open" && (
              <Secret
                prefix="moments-"
                name="confirm"
                numeric
                label="تأكيد رمز الذكريات"
              />
            )}
            {mode === "setup" && (
              <p>اختر رمزًا مستقلًا من أربعة أرقام لحماية ذكرياتك.</p>
            )}
            <button className="memory-submit" type="submit">
              <KeyRound size={17} />
              {busy
                ? "جارٍ التحقق…"
                : mode === "open"
                  ? "فتح الذكريات"
                  : "حفظ رمز الذكريات"}
            </button>
            {mode !== "setup" && (
              <button
                type="button"
                className="memory-forgot"
                onClick={() =>
                  switchTo(
                    mode === "reset" ? (enter ? "open" : "change") : "reset",
                  )
                }
              >
                {mode === "reset" ? "رجوع" : "نسيت رمز الدخول؟"}
              </button>
            )}
          </fieldset>
        </form>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          {!mode && (
            <button
              onClick={() => {
                fail("");
                again((n) => n + 1);
              }}
            >
              إعادة المحاولة
            </button>
          )}
        </p>
      )}
    </section>
  );
}
