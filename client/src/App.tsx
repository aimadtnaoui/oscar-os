import { Brand } from "./Brand";
import { Dial } from "./Dial";
import { useEffect, useState } from "react";
import { ArrowLeft, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { SystemStatus } from "./SystemStatus";
import { Landscape } from "./Landscape";
import { useAccess, type Access } from "./access";
import { ConnectionGuard, useOnline } from "./ConnectionGuard";
import { Shell } from "./Shell";

declare const __APP_VERSION__: string;

function Login({ access, online }: { access: Access; online: boolean }) {
  useEffect(() => {
    const open = (e: MessageEvent) => {
      if (e.data === "oscar-inbox-open") location.hash = "notifications";
    };
    navigator.serviceWorker?.addEventListener("message", open);
    return () => navigator.serviceWorker?.removeEventListener("message", open);
  }, []);
  const [visible, setVisible] = useState(false);
  return (
    <main className="entry">
      <section className="panel">
        <Brand />
        <form
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            if (!online) return;
            const form = event.currentTarget;
            const value = String(new FormData(form).get("password"));
            setVisible(false);
            form.reset();
            void access.login(value);
          }}
        >
          <div className="eyebrow">
            <span />
            وصول خاص
          </div>
          <h1>تسجيل الدخول</h1>
          <label htmlFor="password">كلمة المرور</label>
          <div className="field">
            <LockKeyhole aria-hidden size={19} />
            <input
              id="password"
              dir="auto"
              type={visible ? "text" : "password"}
              placeholder="أدخل كلمة المرور"
              name="password"
              autoComplete="current-password"
              required
              maxLength={256}
              disabled={access.busy || access.loading || !online}
            />
            <button
              type="button"
              className="eye"
              aria-label={visible ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
              aria-pressed={visible}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
          <button
            className="primary"
            type="submit"
            disabled={access.busy || access.loading || !online}
          >
            {access.busy ? "جارٍ الدخول…" : "دخول"}{" "}
            <ArrowLeft size={21} aria-hidden />
          </button>
          <div className="login-error" role="alert">
            {online
              ? access.error
              : "انقطع الاتصال بالإنترنت. يتطلّب تسجيل الدخول اتصالًا بالشبكة."}
          </div>
        </form>
        <footer>
          <SystemStatus />
          <span dir="ltr">V {__APP_VERSION__}</span>
        </footer>
      </section>
      <div className="scene">
        <Landscape />
        <Dial />
      </div>
    </main>
  );
}

export function App() {
  const access = useAccess();
  const online = useOnline();
  return access.data ? (
    <>
      <Shell access={access} data={access.data} />
      {!online && <ConnectionGuard />}
    </>
  ) : (
    <Login access={access} online={online} />
  );
}
