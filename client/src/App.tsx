import { Trust, Recovery, Secret } from "./OwnerSecurity";
import { Brand } from "./Brand";
import { Dial } from "./Dial";
import { useEffect, useState } from "react";
import { ArrowLeft, LockKeyhole } from "lucide-react";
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
  const [forgot, setForgot] = useState(false);
  const { pin, trusted } = access.mode;
  const title = pin ? "رمز الدخول" : "كلمة المرور";
  return (
    <main className="entry">
      <section className="panel">
        <Brand />
        {pin && forgot ? (
          <Recovery access={access} back={() => setForgot(false)} />
        ) : (
          <form
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              if (!online) return;
              const form = event.currentTarget;
              const fields = new FormData(form);
              const value = String(fields.get("password"));
              form.reset();
              void access.login(value, fields.has("trust"));
            }}
          >
            <div className="eyebrow">
              <span />
              وصول خاص
            </div>
            <h1>تسجيل الدخول</h1>
            <label htmlFor="password">{title}</label>
            <div className="field">
              <LockKeyhole aria-hidden size={19} />
              <Secret
                key={title}
                name="password"
                label={title}
                numeric={pin}
                disabled={access.busy || access.loading || !online}
              />
            </div>
            {pin && !trusted && <Trust />}
            <button
              className="primary"
              type="submit"
              disabled={access.busy || access.loading || !online}
            >
              {access.busy ? "جارٍ الدخول…" : "دخول"}{" "}
              <ArrowLeft size={21} aria-hidden />
            </button>
            {pin && (
              <button
                className="forgot"
                type="button"
                disabled={access.busy}
                onClick={() => setForgot(true)}
              >
                هل نسيت رمز الدخول؟
              </button>
            )}
            <div className="login-error" role="alert">
              {online
                ? access.error
                : "انقطع الاتصال بالإنترنت. يتطلّب تسجيل الدخول اتصالًا بالشبكة."}
            </div>
          </form>
        )}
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
