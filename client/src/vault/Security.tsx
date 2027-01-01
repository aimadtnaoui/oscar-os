import { useHold, usePrivateTimeline } from "../history/controls";
import { Blocked, conflict, type Step } from "../history/engine";
import { SearchDialog, Result } from "../search/Search";
import { localSearch } from "../search/local";
import {
  useLayoutEffect,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { z } from "zod";
import {
  Trash2,
  RotateCcw,
  ArrowRight,
  Eye,
  EyeOff,
  Settings2,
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
  type SecretAction,
  type SecretLinks,
} from "../../../shared/vault";
import { api, putFile, message, Problem, type Shelf } from "./shelf";
import { encryptItem, decryptItem, protect, reveal, fits } from "./crypto";

import { Modal } from "./media";
import { Gate, KeySettings } from "./Protection";
import { keyInfo, type Access } from "./access";
import type { KeyInfo } from "../../../shared/vault-access";
const schema = z.strictObject({
  title: z.string(),
  folder: z.string(),
  category: z.string(),
  fields: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  files: z.array(
    z.strictObject({ id: uuid, name: z.string(), size: z.int().positive() }),
  ),
});
type Item = z.infer<typeof schema> & {
  id: string;
  revision: number;
  trashed: boolean;
  envelope?: Of<"secret">;
};
const fileIds = (item?: Item) => item?.files.map((f) => f.id) ?? [];
const cleanupWarning =
  "حُفظ التغيير وحُجب الوصول. سيُعاد حذف الملفات المتبقية عند الحفظ التالي.";

function blank(): Item {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    trashed: false,
    title: "",
    folder: "",
    category: "",
    fields: [{ label: "", value: "" }],
    files: [],
  };
}
type Action = { id: string; target: Of<"secret"> | "trash" | "restore" };
type Execute = (
  action: Action,
  revision: number,
  request: string,
) => Promise<number>;
// Only ciphertext, opaque IDs and movement instructions enter the private
// history. The current unlocked editor supplies access through a revocable ref.
function privateStep(
  ref: { current: Execute | null },
  id: string,
  before: number,
  after: number,
  back: Action["target"],
  forward: Action["target"],
): Step {
  return {
    scope: id,
    before,
    after,
    async run(redo, revision, request) {
      if (!ref.current) throw new Blocked(conflict);
      return ref.current(
        { id, target: redo ? forward : back },
        revision,
        request,
      );
    },
  };
}
const idle = 300000;
async function saveEnvelope(
  doc: Of<"secret">,
  revision: number,
  signal: AbortSignal,
  authorization: string,
  links: SecretLinks,
  request: string = crypto.randomUUID(),
) {
  if (!documentSchema.safeParse(doc).success)
    throw new Problem("تجاوز العنصر حد الحفظ المشفّر. قلّل طول الحقول.");
  const result = await api("", {
    signal,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Oscar": "1",
      Authorization: authorization,
    },
    body: JSON.stringify({
      doc,
      links,
      request,
      revision,
    }),
  });
  const row: Stored & { cleanupPending: boolean } = await result.json();
  return row;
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
    const page: {
      rows: (Stored & { trashed: boolean })[];
      damaged: string[];
      next: string | null;
    } = await (
      await api("/security?after=" + next, {
        headers: { Authorization: authorization },
        signal,
      })
    ).json();
    damaged.push(...page.damaged);
    for (const { doc, revision, trashed } of page.rows) {
      signal.throwIfAborted();
      if (doc.kind !== "secret") throw Error();
      try {
        items.push({
          ...schema.parse(await decryptItem(master, doc)),
          id: doc.id,
          envelope: doc,
          trashed,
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
    [info, configured] = useState<KeyInfo & { controller: AbortController }>(),
    [error, fail] = useState("");
  const broadcast = useRef<BroadcastChannel | null>(null);

  const close = useRef(lock);
  useEffect(() => {
    const controller = new AbortController();

    const signal = controller.signal;
    void keyInfo(AbortSignal.any([signal, AbortSignal.timeout(12000)]))
      .then((value) => {
        if (!signal.aborted) configured({ ...value, controller });
      })
      .catch((e) => {
        if (!signal.aborted)
          fail(
            e instanceof Problem && e.status === 401
              ? e.message
              : "تعذّر التحقق من إعدادات الخزنة. راجع الاتصال.",
          );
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
  async function enter(auth: Access, changed: boolean) {
    const controller = info!.controller;
    const signal = controller.signal;
    signal.throwIfAborted();
    if (changed) broadcast.current?.postMessage("vault-rotated");
    const result = await readItems(auth, signal);
    signal.throwIfAborted();
    set(result.items);
    mark(result.damaged);
    open(auth);
    // Retry interrupted cleanup after a verified unlock, without blocking access.
    void api("/security/cleanup", {
      signal,
      method: "POST",
      headers: { "X-Oscar": "1", Authorization: auth.authorization },
    })
      .then((res) => res.json())
      .then(({ freed }) => {
        if (freed && !signal.aborted) void s.meter();
      })
      .catch(() => {
        /* Pending work persists until the next unlock. */
      });
  }
  function renew(auth: Access) {
    const controller = info!.controller;
    const signal = controller.signal;
    signal.throwIfAborted();
    broadcast.current?.postMessage("vault-rotated");
    open(auth);
  }
  if (!info)
    return error ? (
      <div role="alert">
        {error}
        <button onClick={lock}>إعادة المحاولة</button>
      </div>
    ) : (
      <div className="space-loading" role="status">
        جارٍ التحقق من الخزنة…
      </div>
    );
  if (access)
    return (
      <Unlocked
        s={s}
        access={access}
        renew={renew}
        damaged={damaged}
        entries={entries}
        set={set}
        lock={lock}
        lifetime={info.controller}
      />
    );
  return (
    <Gate
      info={info}
      signal={info.controller.signal}
      enter={enter}
      lock={lock}
    />
  );
}
function Unlocked({
  s,
  access: { master, authorization },
  renew,
  damaged,
  entries,
  set,
  lock,
  lifetime,
}: {
  s: Shelf;
  access: Access;
  renew: (auth: Access) => void;
  damaged: string[];
  entries: Item[];
  set: (items: Item[]) => void;
  lock: () => void;
  lifetime: AbortController;
}) {
  // Revocation is enforced by the API for every operation. A heartbeat also
  // removes already rendered state on a different device even if it is idle.
  const close = useRef(lock);
  const [settings, manage] = useState<KeyInfo>();
  async function refresh(grant: string) {
    const current = await keyInfo(lifetime.signal);
    lifetime.signal.throwIfAborted();
    if (
      !current.keys ||
      !grant.startsWith("Vault " + current.keys.revision + ".")
    )
      return lock();
    manage(current);
  }
  const panel = useRef<HTMLFieldSetElement>(null);
  const [searching, find] = useState(false);
  useLayoutEffect(() => {
    const launch = (e: Event) => {
      e.preventDefault();
      if (!lifetime.signal.aborted && panel.current && !panel.current.hidden)
        find(true);
    };
    document.addEventListener("oscar-search", launch);
    return () => document.removeEventListener("oscar-search", launch);
  }, [lifetime]);
  useEffect(() => {
    const controller = lifetime;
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
      find(false);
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
  const active = entries.filter((x) => !x.trashed),
    trash = entries.filter((x) => x.trashed);
  const [confirmation, ask] = useState<{
    title: string;
    body: ReactNode;
    action: string;
    proceed: () => void;
  }>();
  const approvedLink = useRef<HTMLElement | null>(null);
  const [bin, showBin] = useState(false),
    [notice, notify] = useState("");
  const [discard, drop] = useState<string[]>([]);
  const title = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(() => active.length === 0);
  const [draft, edit] = useState<Item>(() => active[0] ?? blank());
  const [folder, filter] = useState(""),
    [category, choose] = useState("");
  const [shown, toggle] = useState(-1),
    [busy, work] = useState(""),
    [error, fail] = useState(""),
    [saved, done] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const original = active.find((t) => t.id === draft.id);
  const changed =
    original !== draft &&
    Boolean(
      original ||
      discard.length ||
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
      if (e.defaultPrevented || !(e.target instanceof Element)) return;
      const target = e.target.closest<HTMLElement>(
        "nav a,.mobile-settings,.v-tabs button:not([aria-pressed=true])",
      );
      if (!target || target === approvedLink.current) return;
      e.preventDefault();
      e.stopPropagation();
      ask({
        title: "مغادرة الخزنة",
        body: <p>هل تريد مغادرة الخزنة وتجاهل التعديلات غير المحفوظة؟</p>,
        action: "مغادرة الخزنة",
        proceed: () => {
          // Replay only this navigation, keeping the other navigation guards.
          approvedLink.current = target;
          try {
            target.click();
          } finally {
            approvedLink.current = null;
          }
        },
      });
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guard, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guard, true);
    };
  }, [changed, busy]);
  function select(d: Item) {
    if (d.id === draft.id) {
      setEditing(true);
      requestAnimationFrame(() => title.current?.focus());
      return;
    }
    if (changed) {
      ask({
        title: "تجاهل التعديلات",
        body: <p>هل تريد تجاهل التعديلات غير المحفوظة على العنصر الحالي؟</p>,
        action: "تجاهل التعديلات",
        proceed: () => openDraft(d),
      });
    } else openDraft(d);
  }
  function openDraft(d: Item) {
    setEditing(true);
    edit(d);
    notify("");
    drop([]);
    requestAnimationFrame(() => title.current?.focus());
    done(false);
    toggle(-1);
    fail("");
  }
  async function task(
    name: string,
    fn: (signal: AbortSignal) => Promise<void>,
  ) {
    if (busy) return;
    const signal = lifetime.signal;
    work(name);
    notify("");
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
  const stack = usePrivateTimeline(lifetime.signal, authorization);
  useHold(changed || !!busy || !!settings || !!confirmation, stack);
  const executor = useRef<Execute | null>(null);
  useLayoutEffect(() => {
    executor.current = async ({ id, target }, revision, request) => {
      const signal = lifetime.signal;
      signal.throwIfAborted();
      const current = entries.find((t) => t.id === id);
      if (!current || current.revision !== revision)
        throw new Blocked(conflict);
      let next: Item;
      try {
        if (typeof target === "string") {
          const response = await api("/security/items", {
            method: "POST",
            signal,
            headers: {
              "X-Oscar": "1",
              "Content-Type": "application/json",
              Authorization: authorization,
            },
            body: JSON.stringify({
              id,
              action: target,
              revision,
              request,
              files: target === "trash" ? fileIds(current) : [],
            }),
          });
          next = {
            ...current,
            revision: (await response.json()).revision,
            trashed: target === "trash",
          };
        } else {
          const clear = schema.parse(await decryptItem(master, target));
          signal.throwIfAborted();
          const saved = await saveEnvelope(
            target,
            revision,
            signal,
            authorization,
            {
              before: fileIds(current),
              after: clear.files.map((f) => f.id),
              discard: [],
            },
            request,
          );
          next = {
            ...clear,
            id,
            revision: saved.revision,
            envelope: target,
            trashed: false,
          };
        }
      } catch (e) {
        if (e instanceof Problem)
          throw new Blocked(e.status === 409 ? conflict : message(e));
        throw e;
      }
      signal.throwIfAborted();
      const list = [next, ...entries.filter((t) => t.id !== id)];
      set(list);
      showBin(next.trashed);
      filter("");
      choose("");
      openDraft(list.find((t) => !t.trashed) ?? blank());
      return next.revision;
    };
    return () => {
      executor.current = null;
    };
  });
  async function save(signal: AbortSignal) {
    const { id, revision, title, folder, category, fields, files } = draft;
    const envelope = await encryptItem(master, id, {
      title,
      folder,
      category,
      fields,
      files,
    });
    signal.throwIfAborted();
    const row = await saveEnvelope(envelope, revision, signal, authorization, {
      before: fileIds(original),
      after: fileIds(draft),
      discard,
    });
    signal.throwIfAborted();
    stack.begin()(
      privateStep(
        executor,
        id,
        revision,
        row.revision,
        original?.envelope ?? "trash",
        original ? envelope : "restore",
      ),
    );
    const savedDraft = { ...draft, revision: row.revision, envelope };
    edit(savedDraft);
    set([savedDraft, ...entries.filter((x) => x.id !== id)]);
    if (folder !== original?.folder) filter("");
    if (category !== original?.category) choose("");
    if (row.cleanupPending) notify(cleanupWarning);
    if (
      discard.length ||
      original?.files.some((x) => !files.some((f) => f.id === x.id))
    )
      void s.meter();
    drop([]);
    done(true);
    toggle(-1);
  }
  function move(item: Item, action: SecretAction) {
    const current = item.id === draft.id;
    void task("جارٍ تحديث الخزنة…", async (signal) => {
      const response = await api("/security/items", {
        method: "POST",
        signal,
        headers: {
          "X-Oscar": "1",
          "Content-Type": "application/json",
          Authorization: authorization,
        },
        body: JSON.stringify({
          action,
          id: item.id,
          revision: item.revision,
          request: crypto.randomUUID(),
          files: action === "trash" ? fileIds(item) : [],
        }),
      });
      const { revision, cleanupPending } = await response.json();
      signal.throwIfAborted();
      if (action === "purge") stack.forget(item.id);
      else
        stack.begin()(
          privateStep(
            executor,
            item.id,
            item.revision,
            revision,
            action === "trash" ? "restore" : "trash",
            action,
          ),
        );
      const others = entries.filter((x) => x.id !== item.id);
      const updated = { ...item, revision, trashed: action === "trash" };
      set(action === "purge" ? others : [updated, ...others]);
      if (current || (action === "restore" && !changed)) {
        setEditing(action === "restore");
        edit(
          action === "restore"
            ? updated
            : (others.find((x) => !x.trashed) ?? blank()),
        );
        drop([]);
        toggle(-1);
        filter("");
        choose("");
      }
      if (action === "purge") void s.meter();
      notify(
        cleanupPending
          ? cleanupWarning
          : {
              trash: "نُقل العنصر إلى سلة المحذوفات.",
              restore: "تمت استعادة العنصر.",
              purge: "حُذف العنصر نهائيًا.",
            }[action],
      );
    });
  }
  function detach(f: Item["files"][number]) {
    ask({
      title: "حذف المرفق",
      body: (
        <p>
          سيُزال المرفق «{f.name}» عند الحفظ. يمكنك التراجع عن إزالة مرفق محفوظ
          ما دامت الخزنة مفتوحة وسجل التراجع متاحًا، لمدة أقصاها 24 ساعة.
        </p>
      ),
      action: "إزالة المرفق",
      proceed: () => {
        if (!original?.files.some((x) => x.id === f.id))
          drop([...discard, f.id]);
        edit({ ...draft, files: draft.files.filter((x) => x.id !== f.id) });
      },
    });
  }
  function removeField(index: number) {
    ask({
      title: "حذف الحقل",
      body: (
        <p>
          هل تريد إزالة الحقل رقم {index + 1} وقيمته؟ يسري الحذف عند الضغط على
          «تشفير وحفظ».
        </p>
      ),
      action: "إزالة الحقل",
      proceed: () => {
        toggle(-1);
        edit({ ...draft, fields: draft.fields.filter((_, i) => i !== index) });
      },
    });
  }
  function switchList() {
    toggle(-1);
    showBin(!bin);
    fail("");
    notify("");
  }
  async function attach(input: File, signal: AbortSignal) {
    if (!fits(input.size))
      throw new Problem("الحد 50 MB شاملاً التشفير. اختر ملفًا أصغر.");
    const id = crypto.randomUUID();
    const blob = await protect(master, draft.id, id, input, signal);
    signal.throwIfAborted();
    await putFile("sealed", blob, id, signal, authorization, draft.id);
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
    Array.from(new Set(active.map((e) => e[key]).filter(Boolean))).map(
      (name) => <option key={name}>{name}</option>,
    );
  const confirmationModal = confirmation && (
    <Modal title={confirmation.title} close={() => ask(undefined)}>
      {confirmation.body}
      <div className="v-line">
        <button type="button" onClick={() => ask(undefined)}>
          إلغاء
        </button>
        <button
          type="button"
          className="v-gold"
          onClick={() => {
            ask(undefined);
            confirmation.proceed();
          }}
        >
          {confirmation.action}
        </button>
      </div>
    </Modal>
  );
  return (
    <>
      {searching && (
        <SearchDialog
          close={() => find(false)}
          local={{
            allowExit: !busy && !changed && !settings,
            render: (query) => {
              const hits = localSearch(entries, query);
              if (!hits.length) return "لا توجد نتائج.";
              return hits.map((hit) => (
                <Result
                  key={hit.id}
                  label="الخزنة الخاصة"
                  title={hit.title}
                  excerpt={hit.excerpt}
                  onClick={() => {
                    const item = active.find((e) => e.id === hit.id);
                    if (!item || busy || lifetime.signal.aborted) return;
                    find(false);
                    manage(undefined);
                    showBin(false);
                    filter("");
                    choose("");
                    toggle(-1);
                    select(item);
                  }}
                />
              ));
            },
          }}
        />
      )}
      <div className="v-tools">
        <button className="v-gold" onClick={lock}>
          <LockKeyhole />
          قفل الآن
        </button>
        {!settings && (
          <button
            disabled={!!busy}
            onClick={() => {
              toggle(-1);
              void task("جارٍ التحقق…", () => refresh(authorization));
            }}
          >
            <Settings2 />
            إعدادات الحماية
          </button>
        )}
        {!settings && (
          <button disabled={!!busy} onClick={switchList} aria-pressed={bin}>
            {bin ? (
              <>
                <ArrowRight /> العودة إلى العناصر
              </>
            ) : (
              <>
                <Trash2 /> سلة المحذوفات <small>{trash.length}</small>
              </>
            )}
          </button>
        )}
        <small>قفل تلقائي بعد 5 دقائق من الخمول</small>
      </div>
      {settings ? (
        <fieldset ref={panel} className="v-manage">
          <KeySettings
            info={settings}
            renew={async (auth) => {
              renew(auth);
              try {
                await refresh(auth.authorization);
              } catch {
                if (!lifetime.signal.aborted) lock();
              }
            }}
            signal={lifetime.signal}
            back={() => manage(undefined)}
          />
          {confirmationModal}
        </fieldset>
      ) : (
        <>
          {damaged.map((id) => (
            <p role="alert" key={id}>
              تعذّرت قراءة العنصر <bdi>{id}</bdi> بسبب تلف بياناته. بقي السجل
              المشفّر دون تغيير.
            </p>
          ))}
          <fieldset
            ref={panel}
            disabled={!!busy}
            data-editor={editing}
            className={bin ? "v-manage" : "v-split"}
          >
            {bin ? (
              <div className="v-trash">
                <h2>سلة المحذوفات</h2>
                <small>
                  تبقى العناصر ومرفقاتها مشفّرة حتى استعادتها أو حذفها نهائيًا.
                </small>
                {!trash.length && <p className="v-blank">السلة فارغة</p>}
                {trash.map((item) => (
                  <div className="v-line" key={item.id}>
                    <span>
                      {item.title}
                      <small>
                        {[item.folder, item.category]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <button onClick={() => move(item, "restore")}>
                      <RotateCcw />
                      استعادة
                    </button>
                    <button
                      className="v-remove"
                      onClick={() =>
                        ask({
                          title: "حذف نهائي",
                          body: (
                            <>
                              <p>
                                سيُحذف العنصر «{item.title}» وجميع مرفقاته
                                نهائيًا.
                              </p>
                              <p>
                                <strong>لا يمكن التراجع عن هذا الإجراء.</strong>
                              </p>
                            </>
                          ),
                          action: "تأكيد الحذف النهائي",
                          proceed: () => move(item, "purge"),
                        })
                      }
                    >
                      <Trash2 />
                      حذف نهائي
                    </button>
                  </div>
                ))}
                {busy && <small role="status">{busy}</small>}
              </div>
            ) : (
              <>
                <div>
                  <div className="v-tools">
                    {changed && (
                      <button className="v-back" onClick={() => select(draft)}>
                        متابعة التعديل
                      </button>
                    )}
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
                    {active
                      .filter(
                        (d) =>
                          (!folder || d.folder === folder) &&
                          (!category || d.category === category),
                      )
                      .map((d) => (
                        <button
                          key={d.id}
                          aria-pressed={d.id === draft.id}
                          onClick={() => select(d)}
                        >
                          {d.title}
                        </button>
                      ))}
                  </div>
                </div>
                <div className="v-detail" spellCheck={false}>
                  <button
                    type="button"
                    className="v-back"
                    onClick={() => {
                      toggle(-1);
                      setEditing(false);
                    }}
                  >
                    العودة إلى القائمة
                  </button>
                  <input
                    autoComplete="off"
                    ref={title}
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
                          onChange={(e) =>
                            edit({ ...draft, [k]: e.target.value })
                          }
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
                      <button
                        title="حذف الحقل"
                        className="v-remove"
                        aria-label={"حذف الحقل " + (i + 1)}
                        onClick={() => removeField(i)}
                      >
                        <Trash2 />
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
                        if (f)
                          void task("تشفير ورفع…", (signal) =>
                            attach(f, signal),
                          );
                      }}
                    />
                  </div>
                  {draft.files.map((f) => (
                    <div className="v-attachment" key={f.id}>
                      <button
                        onClick={() =>
                          void task("التحقق وفك التشفير…", (signal) =>
                            get(f, signal),
                          )
                        }
                      >
                        <ArrowDownToLine />
                        {f.name}
                      </button>
                      <button
                        className="v-remove"
                        title="حذف المرفق"
                        aria-label={"حذف المرفق " + f.name}
                        onClick={() => detach(f)}
                      >
                        <Trash2 />
                      </button>
                    </div>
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
                        (changed
                          ? "تعديلات غير محفوظة"
                          : saved
                            ? "تم الحفظ"
                            : "")}
                    </small>
                  </div>
                  {original && (
                    <button
                      type="button"
                      className="v-trash-action v-remove"
                      onClick={() =>
                        ask({
                          title: "نقل إلى سلة المحذوفات",
                          body: (
                            <>
                              <p>
                                هل تريد نقل «{original.title}» ومرفقاته إلى سلة
                                المحذوفات؟
                              </p>
                              {changed && <p>ستُفقد التعديلات غير المحفوظة.</p>}
                            </>
                          ),
                          action: "تأكيد النقل",
                          proceed: () => move(original, "trash"),
                        })
                      }
                    >
                      نقل إلى سلة المحذوفات
                    </button>
                  )}
                </div>
              </>
            )}
            {confirmationModal}
            {notice && (
              <small className="v-outcome" role="status">
                {notice}
              </small>
            )}
            {error && (
              <p className="v-outcome" role="alert">
                {error}
              </p>
            )}
          </fieldset>
        </>
      )}
    </>
  );
}
