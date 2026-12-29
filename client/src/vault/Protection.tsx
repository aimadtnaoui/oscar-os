import { useState, type FormEvent } from "react";
import {
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Settings2,
} from "lucide-react";
import { maxWords, type KeyInfo } from "../../../shared/vault-access";
import { Problem } from "./shelf";
import {
  changeSettings,
  commit,
  createVault,
  finishReset,
  generateCode,
  keyInfo,
  locked,
  normalizeWord,
  startReset,
  unavailable,
  unlockVault,
  validPassword,
  type Access,
  type Choice,
  type Reset,
} from "./access";

const labels = {
  password: "كلمة المرور",
  key: "مفتاح الاسترجاع",
  word: "كلمة الاسترجاع",
  question: "سؤال الأمان",
};
const methods = ["key", "word", "question"] as const;
function Secret({ name, label }: { name: string; label: string }) {
  const [shown, toggle] = useState(false);
  return (
    <div className="v-password">
      <input
        required
        name={name}
        type={shown ? "text" : "password"}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        dir="auto"
        autoCapitalize="none"
        spellCheck={false}
      />
      <button
        type="button"
        aria-label={(shown ? "إخفاء " : "إظهار ") + label}
        onClick={() => toggle(!shown)}
      >
        {shown ? <EyeOff /> : <Eye />}
      </button>
    </div>
  );
}
function NewPassword({ first = false }: { first?: boolean }) {
  return (
    <>
      <Secret
        name="password"
        label={first ? "كلمة مرور الخزنة" : "كلمة مرور جديدة"}
      />
      <small>اختر 10 أرقام أو عبارة قوية من 12 حرفًا على الأقل.</small>
      <Secret name="repeat" label="تأكيد كلمة المرور" />
    </>
  );
}
function Question() {
  return (
    <>
      <strong>ما هو أسوأ شهر في حياتك؟</strong>
      <div className="v-date" dir="ltr">
        <select name="month" aria-label="الشهر" defaultValue="" required>
          <option value="" disabled>
            MM
          </option>
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i}>{String(i + 1).padStart(2, "0")}</option>
          ))}
        </select>
        <span>/</span>
        <input
          name="year"
          aria-label="السنة"
          required
          autoComplete="off"
          inputMode="numeric"
          pattern="[0-9٠-٩۰-۹]{4}"
          maxLength={4}
          placeholder="YYYY"
        />
      </div>
      <small>
        بعد ثلاث إجابات خاطئة يتعطّل السؤال حتى تعيد تفعيله من داخل الخزنة.
      </small>
    </>
  );
}
function Code({ value }: { value: string }) {
  const [status, notify] = useState("");
  return (
    <>
      <p>احفظ المفتاح خارج الموقع في مكان آمن. لن يظهر مجددًا.</p>
      <code dir="ltr">{value}</code>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            notify("تم النسخ");
          } catch {
            notify("حدّد المفتاح وانسخه يدويًا");
          }
        }}
      >
        <Copy />
        {status || "نسخ مفتاح الاسترجاع"}
      </button>
    </>
  );
}
function answer(data: FormData) {
  const year = String(data.get("year")).replace(/[٠-٩۰-۹]/g, (d) =>
    String(d.charCodeAt(0) % 16),
  );
  if (!/^[0-9]{4}$/.test(year) || Number(year) === 0 || !data.get("month"))
    throw new Problem("أدخل الشهر والسنة بصيغة MM/YYYY.");
  return data.get("month") + "/" + year;
}
function newPassword(data: FormData) {
  const value = String(data.get("password"));
  if (!validPassword(value))
    throw new Problem("أدخل 10 أرقام أو 12 حرفًا على الأقل.");
  if (value !== data.get("repeat"))
    throw new Problem("كلمتا المرور غير متطابقتين.");
  return value;
}
function useTask(signal: AbortSignal) {
  const [busy, work] = useState(false),
    [error, fail] = useState("");
  async function run(task: () => Promise<void>) {
    if (busy || signal.aborted) return;
    work(true);
    fail("");
    try {
      await task();
    } catch (e) {
      if (!signal.aborted)
        fail(
          e instanceof Problem
            ? e.message
            : "تعذّر التحقق. راجع البيانات المدخلة وحاول مجددًا.",
        );
    } finally {
      if (!signal.aborted) work(false);
    }
  }
  return { busy, error, fail, run };
}

type Pending = Awaited<ReturnType<typeof createVault>>;
export function Gate({
  info,
  signal,
  enter,
  lock,
}: {
  info: KeyInfo;
  signal: AbortSignal;
  enter: (access: Access, changed: boolean) => Promise<void>;
  lock: () => void;
}) {
  const { busy, error, run, fail } = useTask(signal);
  const [mode, choose] = useState<Choice | "forgot">("password");
  const [pending, prepare] = useState<Pending>();
  const [reset, verified] = useState<Reset>();
  const [disabled, disable] = useState(info.disabled);
  const first = !info.keys;
  function select(value: typeof mode) {
    choose(value);
    verified(undefined);
    fail("");
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void run(async () => {
      if (pending) return enter(await commit(pending.prepared, signal), true);
      if (reset)
        return enter(await finishReset(reset, newPassword(data), signal), true);
      if (first) {
        const result = await createVault(info, newPassword(data), signal);
        if (!signal.aborted) prepare(result);
        return;
      }
      const fresh = await keyInfo(signal);
      if (!fresh.keys) return lock();
      if (mode === "password")
        return enter(
          await unlockVault(fresh, String(data.get("password")), signal),
          false,
        );
      if (mode === "forgot") return;
      const input =
        mode === "question" ? answer(data) : String(data.get("value"));
      try {
        const result = await startReset(fresh, mode, input, signal);
        if (!signal.aborted) verified(result);
      } catch (err) {
        if (err instanceof Problem && err.message === locked) disable(true);
        throw err;
      }
    });
  }
  const missing =
    !info.ready &&
    (first || mode !== "password" || info.keys?.doc.version === 3);
  return (
    <div className="v-lock">
      <LockKeyhole />
      <h2>
        {pending
          ? labels.key
          : first
            ? "إنشاء خزنتي الخاصة"
            : reset
              ? "تعيين كلمة مرور جديدة"
              : mode === "password"
                ? "خزنتي الخاصة"
                : mode === "forgot"
                  ? "استرجاع الخزنة"
                  : labels[mode]}
      </h2>
      {missing ? (
        <p role="alert">{unavailable}</p>
      ) : mode === "forgot" ? (
        <>
          <p>اختر وسيلة واحدة لاستعادة الوصول.</p>
          <div className="v-options">
            {methods.map(
              (m) =>
                (m === "key" || info.salts[m]) && (
                  <button
                    key={m}
                    disabled={m === "question" && disabled}
                    onClick={() => select(m)}
                  >
                    استخدام {labels[m]}
                  </button>
                ),
            )}
          </div>
          {disabled && <small>{locked}</small>}
          <button onClick={() => select("password")}>رجوع</button>
        </>
      ) : (
        <form
          key={pending ? "created" : reset ? "verified" : mode}
          onSubmit={submit}
          autoComplete="off"
        >
          {pending ? (
            <Code value={pending.code} />
          ) : first || reset ? (
            <NewPassword first={first} />
          ) : mode === "password" ? (
            <>
              <small>كلمة مرور مستقلة عن تسجيل الدخول</small>
              <Secret name="password" label="كلمة مرور الخزنة" />
            </>
          ) : mode === "question" ? (
            <Question />
          ) : (
            <Secret name="value" label={labels[mode]} />
          )}
          <button
            disabled={busy || (!reset && mode === "question" && disabled)}
            className="v-gold"
          >
            <KeyRound />
            {busy
              ? "جارٍ التحقق…"
              : pending
                ? "حفظت المفتاح · تفعيل الخزنة"
                : first
                  ? "إنشاء مفتاح الاسترجاع"
                  : reset
                    ? "استرجاع"
                    : mode === "password"
                      ? "فتح الخزنة"
                      : "تحقق"}
          </button>
          {pending ? (
            <button type="button" disabled={busy} onClick={lock}>
              إلغاء
            </button>
          ) : (
            !first && (
              <button
                type="button"
                disabled={busy}
                onClick={() => select("forgot")}
              >
                {mode === "password" ? "هل نسيت كلمة المرور؟" : "رجوع"}
              </button>
            )
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function KeySettings({
  info,
  signal,
  renew,
  back,
}: {
  info: KeyInfo;
  signal: AbortSignal;
  renew: (access: Access) => Promise<void>;
  back: () => void;
}) {
  const { busy, error, run, fail } = useTask(signal);
  const [mode, choose] = useState<Choice>();
  const [count, resize] = useState(1);
  const [code, generate] = useState("");
  const [saved, done] = useState(false);
  const [enable, toggle] = useState(false);
  function select(value?: Choice) {
    choose(value);
    resize(1);
    generate("");
    toggle(false);
    fail("");
    done(false);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode) return;
    const data = new FormData(e.currentTarget);
    void run(async () => {
      const current = String(data.get("current"));
      const password = mode === "password" ? newPassword(data) : current;
      const values =
        mode === "question" && !enable
          ? [answer(data)]
          : [
              ...new Set(
                data.getAll("word").map((x) => normalizeWord(String(x))),
              ),
            ];
      if (mode === "word" && values.some((v) => !v))
        throw new Problem("أدخل صيغة صالحة في كل حقل.");
      const result = await changeSettings(
        info,
        current,
        { action: enable ? "enable" : mode, password, values, code },
        signal,
      );
      await renew(result);
      select();
      done(true);
    });
  }
  return (
    <div className="v-lock">
      <Settings2 />
      <h2>{mode ? labels[mode] : "إعدادات الحماية"}</h2>
      {!info.ready ? (
        <p role="alert">{unavailable}</p>
      ) : !mode ? (
        <div className="v-options">
          {(["password", ...methods] as const).map((m) => (
            <button key={m} onClick={() => select(m)}>
              {labels[m]}
              <small>
                {m === "question" && info.disabled
                  ? "معطّل"
                  : m === "key"
                    ? "تجديد"
                    : m === "password" || info.salts[m]
                      ? "تغيير"
                      : "إعداد"}
              </small>
            </button>
          ))}
        </div>
      ) : (
        <form key={mode} onSubmit={submit} autoComplete="off">
          <Secret name="current" label="كلمة المرور الحالية" />
          {mode === "password" ? (
            <NewPassword />
          ) : mode === "key" ? (
            code ? (
              <>
                <Code value={code} />
                <small>سيُبطل المفتاح السابق عند الحفظ.</small>
              </>
            ) : (
              <button type="button" onClick={() => generate(generateCode())}>
                توليد مفتاح جديد
              </button>
            )
          ) : mode === "word" ? (
            <>
              <small>
                اكتب كل صيغة مقبولة في حقل مستقل. نتجاهل اختلاف حالة الأحرف
                الإنجليزية. الحفظ يستبدل الصيغ السابقة.
              </small>
              {Array.from({ length: count }, (_, i) => (
                <Secret
                  key={i}
                  name="word"
                  label={i ? "صيغة إضافية " + i : "كلمة الاسترجاع"}
                />
              ))}
              <div className="v-line">
                {count < maxWords && (
                  <button type="button" onClick={() => resize(count + 1)}>
                    إضافة صيغة
                  </button>
                )}
                {count > 1 && (
                  <button type="button" onClick={() => resize(count - 1)}>
                    إزالة آخر صيغة
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {info.disabled && (
                <label>
                  <input
                    type="checkbox"
                    checked={enable}
                    onChange={() => toggle(!enable)}
                  />{" "}
                  إعادة تفعيل السؤال بإجابته الحالية
                </label>
              )}
              {!enable && <Question />}
              <small>
                التاريخ سهل التخمين إذا تسرّبت قاعدة البيانات وسر الخادم معًا.
              </small>
            </>
          )}
          {(mode !== "key" || code) && (
            <button className="v-gold" disabled={busy}>
              {busy
                ? "جارٍ الحفظ…"
                : mode === "key"
                  ? "حفظت المفتاح · إبطال السابق"
                  : "حفظ التغييرات"}
            </button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {saved && (
        <small role="status">
          حُفظت التغييرات وأُبطلت صلاحيات الفتح السابقة.
        </small>
      )}
      <button disabled={busy} onClick={() => (mode ? select() : back())}>
        {mode ? "رجوع" : "العودة إلى الخزنة"}
      </button>
    </div>
  );
}
