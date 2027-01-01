import { useState, type FormEvent } from "react";
import {
  lockTimes,
  question,
  normalizeWord,
  type Device,
} from "../../shared/auth";
import { request, waitMessage, type Access } from "./access";
import "./auth.css";

export function Trust() {
  return (
    <label className="owner-trust">
      <input type="checkbox" name="trust" /> الوثوق بهذا المتصفح لمدة 30 يوماً
      لاسترداد الرمز بالسؤال
    </label>
  );
}
function Secret({
  label,
  name,
  numeric = false,
}: {
  label: string;
  name: string;
  numeric?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="password"
        name={name}
        dir="auto"
        required
        inputMode={numeric ? "numeric" : undefined}
        pattern={numeric ? "[0-9]{4}" : undefined}
        maxLength={numeric ? 4 : name === "current" ? 256 : 128}
        autoComplete={name === "current" ? "current-password" : "new-password"}
      />
    </label>
  );
}
function NewPin() {
  return (
    <>
      <Secret label="رمز الدخول الجديد (4 أرقام)" name="pin" numeric />
      <Secret label="تأكيد الرمز الجديد" name="confirm" numeric />
    </>
  );
}
function Answer() {
  return (
    <label>
      {question}
      <input
        name="answer"
        type="month"
        required
        autoComplete="off"
        dir="ltr"
        placeholder="YYYY-MM"
        pattern="[0-9]{4}-(0[1-9]|1[0-2])"
      />
    </label>
  );
}
function Words() {
  const [n, change] = useState(1);
  return (
    <>
      <p>
        اختر عبارة استرداد قوية ومستقلة عن الخزنة. لكل صيغة 12 حرفاً على الأقل
        دون المسافات والشرطات. لا يهم حجم الأحرف الإنجليزية.
      </p>
      {Array.from({ length: n }, (_, i) => (
        <Secret
          key={i}
          name="words"
          label={i ? "صيغة أخرى " + i : "كلمة الاسترداد"}
        />
      ))}
      <div className="auth-options">
        {n < 4 && (
          <button type="button" onClick={() => change(n + 1)}>
            إضافة صيغة
          </button>
        )}
        {n > 1 && (
          <button type="button" onClick={() => change(n - 1)}>
            إزالة آخر صيغة
          </button>
        )}
      </div>
    </>
  );
}
type Action =
  | "setup"
  | "pin"
  | "answer"
  | "words"
  | "timeout"
  | "revoke"
  | "question"
  | "word"
  | "reset";
function useCommand() {
  const [message, say] = useState("");
  const [pending, wait] = useState(false);
  async function send(
    event: FormEvent<HTMLFormElement>,
    action: Action,
    success: () => Promise<void>,
  ) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (fields.get("pin") !== fields.get("confirm"))
      return say("الرمزان غير متطابقين.");
    const body: Record<string, unknown> = {
      ...Object.fromEntries(fields),
      action,
    };
    delete body.confirm;
    if (fields.has("trust")) body.trust = true;
    if (fields.has("minutes")) body.minutes = Number(fields.get("minutes"));
    if (fields.has("answer"))
      body.answer = String(fields.get("answer")).split("-").reverse().join("/");
    if (fields.has("words")) {
      const words = fields.getAll("words").map(String);
      if (words.some((w) => normalizeWord(w).length < 12 || !/\p{L}/u.test(w)))
        return say(
          "يلزم لكل صيغة 12 محرفاً على الأقل تتضمن حروفاً دون احتساب المسافات والشرطات.",
        );
      body.words = words;
    }
    wait(true);
    say("");
    try {
      const response = await request("auth", body);
      if (!response.ok) {
        return say(
          response.status === 429
            ? waitMessage(response)
            : response.status === 400
              ? "راجع صيغة المعلومات المدخلة."
              : response.status === 401
                ? action === "reset"
                  ? "انتهت صلاحية الاسترداد. ابدأ من جديد."
                  : "لم ينجح التحقق. راجع المعلومات أو سجّل الدخول مجدداً."
                : "تعذّر إتمام العملية حالياً.",
        );
      }
      form.reset();
      await success();
    } catch {
      say("تعذّر تأكيد العملية. تحقّق من الاتصال.");
    } finally {
      wait(false);
    }
  }
  return { message, say, pending, send };
}
export function Recovery({
  access,
  back,
}: {
  access: Access;
  back: () => void;
}) {
  const [step, set] = useState<"question" | "word" | "reset">("word");
  const { message, say, pending, send } = useCommand();
  return (
    <form
      key={step}
      method="post"
      className="auth-form"
      onSubmit={(event) =>
        void send(event, step, async () => {
          if (step !== "reset") {
            set("reset");
            return;
          }
          await access.securityChanged();
          back();
        })
      }
    >
      <h1>{step === "reset" ? "تعيين رمز جديد" : "استرداد رمز الدخول"}</h1>
      <fieldset disabled={pending}>
        {step === "reset" ? (
          <NewPin />
        ) : (
          <>
            <div className="auth-options">
              <button
                type="button"
                aria-pressed={step === "word"}
                onClick={() => {
                  say("");
                  set("word");
                }}
              >
                كلمة الاسترداد
              </button>
              <button
                type="button"
                aria-pressed={step === "question"}
                disabled={!access.mode.trusted}
                onClick={() => {
                  say("");
                  set("question");
                }}
              >
                سؤال الأمان
              </button>
            </div>
            {!access.mode.trusted && (
              <p>سؤال الأمان متاح فقط من متصفح موثوق.</p>
            )}
            {step === "word" ? (
              <Secret name="word" label="أدخل كلمة الاسترداد" />
            ) : (
              <Answer />
            )}
          </>
        )}
        <button className="primary">
          {step === "reset" ? "حفظ الرمز" : "تحقق"}
        </button>
        <button type="button" className="forgot" onClick={back}>
          العودة إلى تسجيل الدخول
        </button>
      </fieldset>
      <div role="alert" className="login-error">
        {message}
      </div>
    </form>
  );
}
const labels = {
  setup: "إعداد رمز الدخول والاسترداد",
  pin: "تغيير رمز الدخول",
  words: "تغيير كلمة الاسترداد",
  answer: "تعديل جواب سؤال الأمان",
  timeout: "القفل التلقائي",
  revoke: "الأجهزة المتصلة",
};
type Setting = keyof typeof labels;
function duration(minutes: number) {
  return minutes === -1
    ? "تعطيل القفل التلقائي"
    : minutes === 0
      ? "فور المغادرة"
      : minutes === 1
        ? "دقيقة واحدة"
        : minutes === 2
          ? "دقيقتان"
          : minutes + (minutes <= 10 ? " دقائق" : " دقيقة");
}
const date = (t: number) => new Date(t).toLocaleString("ar-MA");
export function OwnerSecurity({ access }: { access: Access }) {
  const { mode } = access;
  const [selected, select] = useState<Setting>();
  const [devices, show] = useState<Device[]>([]);
  const { message, say, send, pending } = useCommand();
  const [loading, load] = useState(false);
  const others = devices.filter((d) => !d.current);
  async function open(action: Setting) {
    say("");
    select(undefined);
    if (action === selected) return;
    if (action === "revoke") {
      load(true);
      try {
        const res = await request("auth", { action: "devices" });
        if (!res.ok) throw Error();
        show(await res.json());
      } catch {
        say("تعذّر تحميل الأجهزة. أعد المحاولة.");
        return;
      } finally {
        load(false);
      }
    }
    select(action);
  }
  return (
    <section className="owner-security">
      <h2>الأمان</h2>
      {!mode.ready ? (
        <p>إعداد رمز الدخول يتطلب تهيئة سر المصادقة على الخادم.</p>
      ) : (
        <>
          {mode.pin ? (
            <p>القفل بعد المغادرة · {duration(mode.minutes)}</p>
          ) : (
            <p>تستمر كلمة المرور الحالية حتى اكتمال الإعداد.</p>
          )}
          <div className="auth-options">
            {(Object.keys(labels) as Setting[])
              .filter((k) => (k === "setup") !== mode.pin)
              .map((k) => (
                <button
                  key={k}
                  disabled={pending || loading}
                  aria-pressed={selected === k}
                  onClick={() => void open(k)}
                >
                  {labels[k]}
                </button>
              ))}
          </div>
          {selected && (
            <form
              key={selected}
              method="post"
              className="auth-form"
              onSubmit={(event) =>
                void send(event, selected, async () => {
                  select(undefined);
                  if (selected !== "revoke") await access.securityChanged();
                  say(
                    selected === "revoke"
                      ? "تم تسجيل الخروج عن بُعد."
                      : "تم حفظ إعدادات الأمان.",
                  );
                })
              }
            >
              <fieldset disabled={pending}>
                {selected === "revoke" &&
                  devices.map((d) => (
                    <div className="owner-device" key={d.id}>
                      <strong>
                        {d.label}
                        {d.current ? " · الجهاز الحالي" : ""}
                      </strong>
                      <p>
                        {d.active ? "جلسة نشطة" : "جلسة غير نشطة"}
                        {d.trusted ? " · موثوق" : ""}
                      </p>
                      <p>
                        تسجيل الدخول {date(d.login)} · آخر نشاط {date(d.seen)}
                      </p>
                    </div>
                  ))}
                {(selected !== "revoke" || others.length > 0) && (
                  <>
                    {selected === "revoke" && (
                      <label>
                        تسجيل الخروج من
                        <select name="device">
                          {others.map((d) => (
                            <option value={d.id} key={d.id}>
                              {d.label} · {date(d.login)}
                            </option>
                          ))}
                          <option value="others">جميع الأجهزة الأخرى</option>
                        </select>
                      </label>
                    )}
                    <Secret
                      name="current"
                      label={
                        mode.pin ? "رمز الدخول الحالي" : "كلمة المرور الحالية"
                      }
                      numeric={mode.pin}
                    />
                    {(selected === "pin" || selected === "setup") && <NewPin />}
                    {(selected === "words" || selected === "setup") && (
                      <Words />
                    )}
                    {(selected === "answer" || selected === "setup") && (
                      <Answer />
                    )}
                    {selected === "setup" && <Trust />}
                    {selected === "timeout" && (
                      <label>
                        مدة القفل بعد المغادرة
                        <select name="minutes" defaultValue={mode.minutes}>
                          {lockTimes.map((n) => (
                            <option key={n} value={n}>
                              {duration(n)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {selected !== "timeout" && selected !== "revoke" && (
                      <p>
                        سيؤدي الحفظ إلى إبطال الجلسات والثقة على الأجهزة الأخرى.
                      </p>
                    )}
                    <button className="primary">
                      {selected === "revoke"
                        ? "تسجيل الخروج عن بُعد"
                        : "حفظ إعدادات الأمان"}
                    </button>
                  </>
                )}
              </fieldset>
            </form>
          )}
          <div role="status">{message}</div>
        </>
      )}
    </section>
  );
}
