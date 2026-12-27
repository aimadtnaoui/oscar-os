import { Brand } from "./Brand";
import { Dial } from "./Dial";
import { useState } from "react";
import { ArrowLeft, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { SystemStatus } from "./SystemStatus";
import { Landscape } from "./Landscape";
import { useAccess, type Access } from "./access";
import { Shell } from "./Shell";

declare const __APP_VERSION__: string;

function Login({ access }: { access: Access }) {
  const [visible, setVisible] = useState(false);
  return (
    <main className="entry">
      <section className="panel">
        <Brand />
        <form
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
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
              disabled={access.busy || access.loading}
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
            disabled={access.busy || access.loading}
          >
            {access.busy ? "جارٍ الدخول…" : "دخول"}{" "}
            <ArrowLeft size={21} aria-hidden />
          </button>
          <div className="login-error" role="alert">
            {access.error}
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
  return access.data ? (
    <Shell access={access} data={access.data} />
  ) : (
    <Login access={access} />
  );
}
