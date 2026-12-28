import { useEffect, useState, useRef } from "react";
import { z } from "zod";
import {
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Plus,
  Paperclip,
  ArrowDownToLine,
} from "lucide-react";
import {
  uuid,
  documentSchema,
  type Of,
  type Stored,
} from "../../../shared/vault";
import { api, putFile, message, Problem, type Shelf } from "./shelf";
import {
  setup,
  unlock,
  recover,
  encryptItem,
  decryptItem,
  protect,
  reveal,
  fits,
} from "./crypto";

const schema = z.strictObject({
  title: z.string(),
  folder: z.string(),
  category: z.string(),
  fields: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  files: z.array(
    z.strictObject({ id: uuid, name: z.string(), size: z.int().positive() }),
  ),
});
type Item = z.infer<typeof schema> & { id: string; revision: number };
function blank(): Item {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    title: "",
    folder: "",
    category: "",
    fields: [{ label: "", value: "" }],
    files: [],
  };
}
type Pending = Awaited<ReturnType<typeof setup>>;
const idle = 300000;
type SessionKeys = { doc: Of<"keys">; revision: number };
type Access = { master: CryptoKey; authorization: string };
async function keyInfo(signal: AbortSignal): Promise<SessionKeys | null> {
  const data = await (await api("/security/keys", { signal })).json();
  if (data === null) return null;
  const doc = documentSchema.parse(data.doc);
  if (
    doc.kind !== "keys" ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1
  )
    throw Error();
  return { doc, revision: data.revision };
}
async function saveEnvelope(
  doc: Of<"keys"> | Of<"secret">,
  revision: number,
  signal: AbortSignal,
  authorization?: string,
): Promise<number> {
  if (!documentSchema.safeParse(doc).success)
    throw new Problem("تجاوز العنصر حد الحفظ المشفّر. قلّل طول الحقول.");
  const result = await api("", {
    signal,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Oscar": "1",
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify({ doc, request: crypto.randomUUID(), revision }),
  });
  const row: Stored = await result.json();
  return row.revision;
}
async function verify(authorization: string, signal: AbortSignal) {
  await api("/security/status", {
    headers: { Authorization: authorization },
    signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
  });
}
async function readItems(
  { master, authorization }: Access,
  signal: AbortSignal,
) {
  const items: Item[] = [],
    damaged: string[] = [];
  let next: string | null = "";
  do {
    const page: { rows: Stored[]; damaged: string[]; next: string | null } =
      await (
        await api("/security?after=" + next, {
          headers: { Authorization: authorization },
          signal,
        })
      ).json();
    damaged.push(...page.damaged);
    for (const { doc, revision } of page.rows) {
      signal.throwIfAborted();
      if (doc.kind !== "secret") throw Error();
      try {
        items.push({
          ...schema.parse(await decryptItem(master, doc)),
          id: doc.id,
          revision,
        });
      } catch {
        damaged.push(doc.id);
      }
    }
    next = page.next;
  } while (next);
  await verify(authorization, signal);
  return { items, damaged };
}
export default function Security({ s }: { s: Shelf }) {
  const [epoch, reset] = useState(0);
  return <Session key={epoch} s={s} lock={() => reset((n) => n + 1)} />;
}
function Session({ s, lock }: { s: Shelf; lock: () => void }) {
  const [entries, set] = useState<Item[]>([]),
    [access, open] = useState<Access>(),
    [damaged, mark] = useState<string[]>([]),
    [keys, configured] = useState<boolean>(),
    [pending, prepare] = useState<Pending>();
  const [recovery, reset] = useState(false),
    [error, fail] = useState(""),
    [busy, work] = useState(false);

  const broadcast = useRef<BroadcastChannel | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const close = useRef(lock);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const signal = controller.signal;
    void keyInfo(signal)
      .then((value) => {
        if (!signal.aborted) configured(!!value);
      })
      .catch(() => {
        if (!signal.aborted) fail("تعذّر التحقق من إعدادات الخزنة.");
      });
    let last = Date.now(),
      timer: number;
    function expire() {
      controller.abort();
      close.current();
    }
    function check() {
      if (Date.now() - last >= idle) expire();
    }
    function touch() {
      if (Date.now() - last >= idle) return expire();
      last = Date.now();
      clearTimeout(timer);
      timer = window.setTimeout(expire, idle);
    }
    touch();
    const opts = { signal: controller.signal };
    for (const event of [
      "pointerdown",
      "pointermove",
      "keydown",
      "input",
      "wheel",
    ])
      window.addEventListener(event, touch, opts);
    window.addEventListener("pagehide", expire, opts);
    window.addEventListener("oscar-expired", expire, opts);
    window.addEventListener("vault-stale", expire, opts);
    document.addEventListener("visibilitychange", check, opts);
    window.addEventListener("focus", check, opts);
    const channel =
      "BroadcastChannel" in window
        ? new BroadcastChannel("oscar-access")
        : null;
    broadcast.current = channel;
    channel?.addEventListener(
      "message",
      (e) => {
        if (e.data === "logout" || e.data === "vault-rotated") expire();
      },
      opts,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
      channel?.close();
    };
  }, []);
  async function enter(pass: string, code: string) {
    if (busy) return;
    const signal = lifetime.current!.signal;
    work(true);
    fail("");
    try {
      // Always fetch fresh envelopes. A locked tab must never unlock from cached keys.
      const current = await keyInfo(signal);
      if (Boolean(current) !== keys) {
        lock();
        return;
      }
      let revision = current?.revision ?? 0;
      let credentials: Awaited<ReturnType<typeof unlock>>;
      if (pending) {
        revision = await saveEnvelope(pending.keys, 0, signal);
        credentials = pending;
        signal.throwIfAborted();
        broadcast.current?.postMessage("vault-rotated");
        configured(true);
        prepare(undefined);
      } else if (!current) {
        const result = await setup(pass);
        signal.throwIfAborted();
        prepare(result);
        return;
      } else if (recovery) {
        const result = await recover(current.doc, code, pass);
        signal.throwIfAborted();
        revision = await saveEnvelope(
          result.keys,
          revision,
          signal,
          "Vault " + revision + "." + result.resetGrant,
        );
        credentials = result;
        signal.throwIfAborted();
        broadcast.current?.postMessage("vault-rotated");
        reset(false);
      } else credentials = await unlock(current.doc, pass);
      signal.throwIfAborted();
      const auth = {
        master: credentials.master,
        authorization: "Vault " + revision + "." + credentials.grant,
      };
      const result = await readItems(auth, signal);
      signal.throwIfAborted();
      set(result.items);
      mark(result.damaged);
      open(auth);
      prepare(undefined);
    } catch (e) {
      if (!signal.aborted)
        fail(
          e instanceof Problem
            ? message(e)
            : "تعذّر فتح الخزنة. تحقق من المفتاح وسلامة البيانات ودعم المتصفح.",
        );
    } finally {
      if (!signal.aborted) work(false);
    }
  }
  if (keys === undefined)
    return error ? (
      <div role="alert">
        {error}
        <button onClick={lock}>إعادة المحاولة</button>
      </div>
    ) : (
      <small>جارٍ التحقق من الخزنة…</small>
    );
  if (access)
    return (
      <Unlocked
        s={s}
        access={access}
        damaged={damaged}
        entries={entries}
        set={set}
        lock={lock}
        lifetime={lifetime}
      />
    );
  return (
    <div className="v-lock">
      <LockKeyhole />
      <h2>
        {pending
          ? "مفتاح الاسترجاع"
          : recovery
            ? "استرجاع الخزنة"
            : keys
              ? "خزنتي الخاصة"
              : "إنشاء خزنتي الخاصة"}
      </h2>
      <p>
        كلمة مرور مستقلة عن تسجيل الدخول. فقدانها مع مفتاح الاسترجاع قد يفقدك
        البيانات نهائيًا.
      </p>
      {pending ? (
        <>
          <p>احفظ هذا المفتاح خارج الموقع في مكان آمن. لن يظهر مجددًا.</p>
          <code dir="ltr">{pending.code}</code>
          <button
            className="v-gold"
            disabled={busy}
            onClick={() => void enter("", "")}
          >
            حفظت المفتاح · تفعيل الخزنة
          </button>
          <button onClick={lock}>إلغاء</button>
        </>
      ) : (
        <form
          autoComplete="off"
          key={String(recovery)}
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            const password = String(data.get("password"));
            if ((!keys || recovery) && password !== data.get("repeat")) {
              fail("كلمتا المرور غير متطابقتين.");
              return;
            }
            form.reset();
            void enter(password, String(data.get("code") ?? ""));
          }}
        >
          {recovery && (
            <input
              type="password"
              name="code"
              autoComplete="off"
              required
              placeholder="مفتاح الاسترجاع"
            />
          )}
          <input
            type="password"
            name="password"
            autoComplete="off"
            required
            minLength={12}
            placeholder={recovery ? "كلمة مرور جديدة" : "كلمة مرور الخزنة"}
          />
          {(!keys || recovery) && (
            <>
              <small>استخدم عبارة فريدة من 12 حرفًا على الأقل</small>
              <input
                type="password"
                name="repeat"
                autoComplete="off"
                required
                placeholder="تأكيد كلمة المرور"
              />
            </>
          )}
          <button disabled={busy} className="v-gold">
            <KeyRound />
            {busy
              ? "جارٍ التحقق…"
              : recovery
                ? "استرجاع"
                : keys
                  ? "فتح الخزنة"
                  : "إنشاء مفتاح الاسترجاع"}
          </button>
          {keys && (
            <button
              disabled={busy}
              type="button"
              onClick={() => {
                reset(!recovery);
                fail("");
              }}
            >
              {recovery ? "رجوع" : "استخدام مفتاح الاسترجاع"}
            </button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function Unlocked({
  s,
  access: { master, authorization },
  damaged,
  entries,
  set,
  lock,
  lifetime,
}: {
  s: Shelf;
  access: Access;
  damaged: string[];
  entries: Item[];
  set: (items: Item[]) => void;
  lock: () => void;
  lifetime: React.RefObject<AbortController | null>;
}) {
  // Revocation is enforced by the API for every operation. A heartbeat also
  // removes already rendered state on a different device even if it is idle.
  const close = useRef(lock);
  const panel = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const controller = lifetime.current!;
    const signal = controller.signal;
    let pending = false;
    const expire = () => {
      if (!signal.aborted) {
        controller.abort();
        close.current();
      }
    };
    async function check() {
      if (pending || signal.aborted) return;
      pending = true;
      try {
        await verify(authorization, signal);
        if (!signal.aborted && !document.hidden && panel.current)
          panel.current.hidden = false;
      } catch {
        expire();
      } finally {
        pending = false;
      }
    }
    const resume = () => {
      if (panel.current) panel.current.hidden = true;
      if (!document.hidden) void check();
    };
    const timer = window.setInterval(() => void check(), 10000);
    window.addEventListener("focus", resume, { signal });
    window.addEventListener("offline", expire, { signal });
    document.addEventListener("visibilitychange", resume, { signal });
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("offline", expire);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [authorization, lifetime]);
  const [draft, edit] = useState<Item>(() => entries[0] ?? blank());
  const [folder, filter] = useState(""),
    [category, choose] = useState("");
  const [shown, toggle] = useState(-1),
    [busy, work] = useState(""),
    [error, fail] = useState(""),
    [saved, done] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const changed =
    entries.find((t) => t.id === draft.id) !== draft &&
    Boolean(
      draft.title ||
      draft.folder ||
      draft.category ||
      draft.files.length ||
      draft.fields.some((f) => f.label || f.value),
    );
  useEffect(() => {
    if (!changed && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const guard = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("nav a,.v-tabs button:not([aria-pressed=true])") &&
        !confirm("مغادرة الخزنة وتجاهل التعديلات غير المحفوظة؟")
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guard, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guard, true);
    };
  }, [changed, busy]);
  function select(d: Item) {
    if (changed && !confirm("تجاهل التعديلات غير المحفوظة؟")) return;
    edit(d);
    done(false);
    toggle(-1);
    fail("");
  }
  async function task(
    name: string,
    fn: (signal: AbortSignal) => Promise<void>,
  ) {
    if (busy) return;
    const signal = lifetime.current!.signal;
    work(name);
    fail("");
    done(false);
    try {
      await fn(signal);
    } catch (e) {
      if (!signal.aborted)
        fail(
          e instanceof Problem
            ? message(e)
            : "تعذّر إتمام العملية أو التحقق من سلامة المحتوى.",
        );
    } finally {
      if (!signal.aborted) work("");
    }
  }
  async function save(signal: AbortSignal) {
    const { id, revision, ...content } = draft;
    const envelope = await encryptItem(master, id, content);
    signal.throwIfAborted();
    const next = await saveEnvelope(envelope, revision, signal, authorization);
    signal.throwIfAborted();
    const savedDraft = { ...draft, revision: next };
    edit(savedDraft);
    set([savedDraft, ...entries.filter((x) => x.id !== id)]);
    done(true);
    toggle(-1);
  }
  async function attach(input: File, signal: AbortSignal) {
    if (!fits(input.size))
      throw new Problem("الحد 50 MB شاملاً التشفير. اختر ملفًا أصغر.");
    const id = crypto.randomUUID();
    const blob = await protect(master, draft.id, id, input, signal);
    signal.throwIfAborted();
    await putFile("sealed", blob, id, signal, authorization);
    signal.throwIfAborted();
    edit({
      ...draft,
      files: [...draft.files, { id, name: input.name, size: input.size }],
    });
    void s.meter();
  }
  async function get(f: Item["files"][number], signal: AbortSignal) {
    const body = await (
      await api("/files/" + f.id, {
        signal,
        headers: { Authorization: authorization },
      })
    ).blob();
    const clear = await reveal(master, draft.id, f.id, body, f.size, signal);
    signal.throwIfAborted();
    await verify(authorization, signal);
    signal.throwIfAborted();
    const a = document.createElement("a");
    a.download = f.name;
    a.href = URL.createObjectURL(clear);
    const release = () => URL.revokeObjectURL(a.href);
    signal.addEventListener("abort", release, { once: true });
    a.click();
    setTimeout(release, 3000);
  }
  function update(i: number, changes: Partial<Item["fields"][number]>) {
    edit({
      ...draft,
      fields: draft.fields.map((f, j) => (i === j ? { ...f, ...changes } : f)),
    });
  }
  const names = (key: "folder" | "category") =>
    Array.from(new Set(entries.map((e) => e[key]).filter(Boolean))).map(
      (name) => <option key={name}>{name}</option>,
    );
  return (
    <>
      <div className="v-tools">
        <button className="v-gold" onClick={lock}>
          <LockKeyhole />
          قفل الآن
        </button>
        <small>قفل تلقائي بعد 5 دقائق من الخمول</small>
      </div>
      {damaged.map((id) => (
        <p role="alert" key={id}>
          تعذّرت قراءة العنصر <bdi>{id}</bdi> بسبب تلف بياناته. بقي السجل المشفّر
          دون تغيير.
        </p>
      ))}
      <fieldset ref={panel} disabled={!!busy} className="v-split">
        <div>
          <div className="v-tools">
            <button onClick={() => select(blank())}>
              <Plus />
              عنصر جديد
            </button>
            <select
              aria-label="المجلدات"
              value={folder}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">كل المجلدات</option>
              {names("folder")}
            </select>
            <select
              aria-label="التصنيفات"
              value={category}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">كل التصنيفات</option>
              {names("category")}
            </select>
          </div>
          <div className="v-list">
            {entries
              .filter(
                (d) =>
                  (!folder || d.folder === folder) &&
                  (!category || d.category === category),
              )
              .map((d) => (
                <button
                  aria-pressed={d.id === draft.id}
                  key={d.id}
                  onClick={() => select(d)}
                >
                  {d.title}
                </button>
              ))}
          </div>
        </div>
        <div className="v-detail" spellCheck={false}>
          <input
            autoComplete="off"
            placeholder="عنوان العنصر"
            value={draft.title}
            onChange={(e) => edit({ ...draft, title: e.target.value })}
          />
          <div className="v-line">
            {(["folder", "category"] as const).map((k) => (
              <label key={k}>
                <input
                  autoComplete="off"
                  placeholder={k === "folder" ? "مجلد" : "تصنيف"}
                  list={"v-" + k}
                  value={draft[k]}
                  onChange={(e) => edit({ ...draft, [k]: e.target.value })}
                />
                <datalist id={"v-" + k}>{names(k)}</datalist>
              </label>
            ))}
          </div>
          {draft.fields.map((f, i) => (
            <div key={i} className="v-field">
              <input
                autoComplete="off"
                placeholder="اسم الحقل"
                value={f.label}
                onChange={(e) => update(i, { label: e.target.value })}
              />
              {shown === i ? (
                <textarea
                  autoComplete="off"
                  dir="auto"
                  placeholder="القيمة"
                  value={f.value}
                  onChange={(e) => update(i, { value: e.target.value })}
                />
              ) : (
                <input
                  type="password"
                  placeholder="القيمة"
                  autoComplete="off"
                  value={f.value}
                  readOnly={f.value.includes("\n")}
                  onChange={(e) => update(i, { value: e.target.value })}
                />
              )}
              <button
                aria-label={shown === i ? "إخفاء" : "إظهار"}
                onClick={() => toggle(shown === i ? -1 : i)}
              >
                {shown === i ? <EyeOff /> : <Eye />}
              </button>
            </div>
          ))}
          <div className="v-tools">
            <button
              onClick={() =>
                edit({
                  ...draft,
                  fields: [...draft.fields, { label: "", value: "" }],
                })
              }
            >
              <Plus />
              حقل
            </button>
            <button onClick={() => file.current?.click()}>
              <Paperclip />
              مرفق مشفّر
            </button>
            <input
              hidden
              type="file"
              ref={file}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void task("تشفير ورفع…", (signal) => attach(f, signal));
              }}
            />
          </div>
          {draft.files.map((f) => (
            <button
              key={f.id}
              onClick={() =>
                void task("التحقق وفك التشفير…", (signal) => get(f, signal))
              }
            >
              <ArrowDownToLine />
              {f.name}
            </button>
          ))}
          <div className="v-line">
            <button
              className="v-gold"
              disabled={!draft.title.trim()}
              onClick={() => void task("جارٍ التشفير…", save)}
            >
              تشفير وحفظ
            </button>
            <small role="status">
              {busy ||
                (changed ? "تعديلات غير محفوظة" : saved ? "تم الحفظ" : "")}
            </small>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
      </fieldset>
    </>
  );
}
