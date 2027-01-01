import { memoryHeaders, memory } from "./lease";
import { general, Blocked, conflict, type Step } from "../history/engine";
import { section } from "../../../shared/vault";
import {
  documentSchema,
  maxFile,
  recordKey,
  recordBytes,
  recordLimit,
  type Doc,
  type Media,
  type Of,
  type Section,
  type Stored,
} from "../../../shared/vault";
export class Problem extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
const messages: Record<number, string> = {
  401: "انتهت جلسة المالك. سجّل الدخول مجددًا.",
  409: "تغيّر السجل في نافذة أخرى. انسخ تعديلاتك قبل إعادة التحميل.",
  413: "تجاوز المحتوى حد الحفظ. قلّل حجمه.",
  422: "راجع تنسيق الملف والبيانات المرتبطة.",
  429: "هناك رفع آخر قيد التنفيذ. انتظر انتهاءه.",
  507: "المساحة المتاحة غير كافية.",
};
export const fileURL = (id: string) =>
  "/api/vault/files/" + encodeURIComponent(id);
export async function api(path: string, init?: RequestInit) {
  const grant = memory();
  const headers = new Headers(init?.headers);
  if (!path.startsWith("/security"))
    for (const [k, v] of Object.entries(memoryHeaders())) headers.set(k, v);
  const response = await fetch("/api/vault" + path, {
    cache: "no-store",
    ...init,
    headers,
  });
  if (grant && grant !== memory()) throw new Problem("تم قفل الذكريات.");
  if (grant && response.status === 403 && !path.startsWith("/security"))
    window.dispatchEvent(new Event("moments-denied"));
  if (!response.ok) {
    if (response.status === 412) window.dispatchEvent(new Event("vault-stale"));
    if (response.status === 401)
      window.dispatchEvent(new Event("oscar-expired"));
    if (path === "/security/items" && !messages[response.status]) {
      const stage = response.headers.get("X-Oscar-Item-Stage");
      const step =
        stage && /^(request|access|record|links|write|commit)$/.test(stage)
          ? stage
          : "http";
      throw new Problem(
        `تعذّر تأكيد العملية. راجع حالة العنصر قبل المحاولة مجددًا. (${response.status} · ${step})`,
      );
    }
    throw new Problem(
      messages[response.status] ??
        "تعذّر الوصول إلى الخزانة. راجع الاتصال والتخزين.",
      response.status,
    );
  }
  return response;
}
export const putFile = async (
  media: Media,
  body: Blob,
  id: string = crypto.randomUUID(),
  signal?: AbortSignal,
  authorization?: string,
  owner?: string,
) => {
  if (body.size > maxFile || !body.size)
    throw new Problem("يجب أن يكون حجم الملف بين بايت واحد و50 MB.");
  await api("/files/" + media + "/" + id, {
    method: "PUT",
    body,
    ...(signal ? { signal } : {}),
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Oscar": "1",
      ...(owner ? { "X-Oscar-Item": owner } : {}),
      ...(authorization ? { Authorization: authorization } : {}),
    },
  });
  return id;
};
export const message = (error: unknown) =>
  error instanceof Problem
    ? error.message
    : "تعذّر إتمام العملية. تحقق من الاتصال والملف.";
type Pending = { doc: Doc; request: string };
// SECURITY keeps its own short-lived state and never enters the autosave queue.
const tooLarge =
  "لم يتم حفظ قصة الشهر والكولاج. تجاوز الحجم 256 KiB. النص محفوظ مؤقتًا في هذه الصفحة.";

// Replay against the original record, even when its page is unmounted.
// Carry only JSON and opaque file references; never capture the old Shelf.
const observers = new Set<
  (key: string, doc: Doc, row: Stored | undefined) => void
>();
function documentStep(
  before: Stored | undefined,
  after: Stored,
  removed = false,
): Step {
  const key = recordKey(after.doc);
  return {
    scope: "vault:" + key,
    before: before?.revision ?? 0,
    after: after.revision,
    async run(redo, revision, request) {
      const target = redo ? (removed ? undefined : after) : before;
      const doc = target?.doc ?? after.doc;
      try {
        const res = await api("", {
          method: "POST",
          headers: { "X-Oscar": "1", "Content-Type": "application/json" },
          body: JSON.stringify({
            doc,
            revision,
            request,
            ...(!target ? { withdraw: true } : {}),
          }),
        });
        const row = await res.json();
        observers.forEach((fn) => fn(key, doc, target ? row : undefined));
        return row.revision;
      } catch (e) {
        if (e instanceof Problem && e.status === 409)
          throw new Blocked(conflict);
        throw e;
      }
    },
  };
}
export class Shelf {
  private committed = new Map<string, Stored>();
  observe = () => {
    const receive = (key: string, doc: Doc, row: Stored | undefined) => {
      if (!this.loaded.has(section(doc))) return;
      if (row) {
        this.rows.set(key, row);
        this.committed.set(key, row);
      } else {
        this.rows.delete(key);
        this.committed.delete(key);
      }
      this.notify();
    };
    observers.add(receive);
    return () => {
      observers.delete(receive);
    };
  };
  rows = new Map<string, Stored>();
  loaded = new Set<Section>(["security"]);
  readonly loading = new Set<Section>();
  private pending = new Map<string, Pending>();
  private timer?: number;
  private writing = false;
  private listeners = new Set<() => void>();
  private version = 0;
  snapshot = () => this.version;
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  notify = () => {
    this.version++;
    this.listeners.forEach((f) => f());
  };
  usage?: { used: number; capacity: number; available: number };
  error = "";
  saveError = "";
  report(error = "") {
    this.error = error;
    this.notify();
  }
  activity = "";
  saved = false;
  get dirty() {
    return !!this.pending.size || this.writing;
  }
  get status() {
    return (
      this.activity ||
      (this.saveError ? "لم يتم الحفظ" : "") ||
      (this.dirty ? "جارٍ الحفظ…" : this.saved ? "تم الحفظ" : "")
    );
  }
  list<K extends Doc["kind"]>(kind: K) {
    return [...this.rows.values()]
      .filter((r) => r.doc.kind === kind)
      .map((r) => r.doc as Of<K>);
  }
  latest<T extends Doc>(doc: T): T {
    return (this.rows.get(recordKey(doc))?.doc as T) ?? doc;
  }
  async achievement(
    doc: Of<"achievement">,
    revision: number,
    remove: boolean,
    request: string,
  ) {
    const key = recordKey(doc),
      before = this.committed.get(key);
    if ((before?.revision ?? 0) !== revision) throw new Problem(conflict);
    const finish = general.begin();
    try {
      const response = await api("", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Oscar": "1" },
        body: JSON.stringify({
          doc,
          revision,
          request,
          ...(remove ? { withdraw: true } : {}),
        }),
      });
      const row = await response.json();
      finish(
        documentStep(
          before,
          remove ? { ...before!, revision: row.revision } : row,
          remove,
        ),
      );
      observers.forEach((fn) => fn(key, doc, remove ? undefined : row));
    } finally {
      finish();
    }
  }
  async meter() {
    try {
      this.usage = await (await api("/usage")).json();
      this.notify();
    } catch {
      /* Missing usage must not prevent text editing. */
    }
  }
  async load(group: Section) {
    if (this.loaded.has(group) || this.loading.has(group)) return;
    this.loading.add(group);
    this.error = "";
    try {
      let next: string | null = "";
      do {
        const result: { rows: Stored[]; next: string | null } = await (
          await api("/" + group + "?after=" + next)
        ).json();
        for (const row of result.rows) {
          const d = documentSchema.parse(row.doc);
          this.rows.set(recordKey(d), { ...row, doc: d });
          this.committed.set(recordKey(d), row);
        }
        next = result.next;
      } while (next);
      this.loaded.add(group);
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading.delete(group);
      this.notify();
    }
  }
  change = (doc: Doc) => {
    if (section(doc) === "security")
      throw new Problem("يتطلب العنصر فتح الخزنة.");
    const key = recordKey(doc);
    const row = this.rows.get(key) ?? {
      revision: 0,
      created: new Date().toISOString(),
    };
    this.rows.set(key, { ...row, doc });
    this.pending.set(key, { doc, request: crypto.randomUUID() });
    this.saved = false;
    clearTimeout(this.timer);
    if (doc.kind === "story" && this.saveError === tooLarge)
      this.saveError = "";
    if (!this.saveError && !this.dragging)
      this.timer = window.setTimeout(this.flush, 500);
    this.notify();
  };
  private async send({ doc, request }: Pending) {
    const key = recordKey(doc);
    const revision = this.rows.get(key)?.revision ?? 0;
    if (recordBytes(doc) > recordLimit(doc))
      throw new Problem(
        doc.kind === "story"
          ? tooLarge
          : "تجاوز السجل 65 كيلوبايت. قلّل النص أو المرفقات قبل إعادة الحفظ.",
      );
    if (!documentSchema.safeParse(doc).success)
      throw new Problem("راجع طول النص والروابط وعدد المرفقات قبل الحفظ.");
    const body = JSON.stringify({ doc, request, revision });
    const finish = (
      section(doc) === "moments" ? memory()!.timeline : general
    ).begin();
    try {
      const response = await api("", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Oscar": "1" },
        body,
      });
      const saved: Stored = await response.json();
      finish(documentStep(this.committed.get(key), saved));
      this.committed.set(key, saved);
      const newer = this.pending.get(key);
      if (newer?.request === request) this.pending.delete(key);
      this.rows.set(key, { ...saved, doc: newer?.doc ?? saved.doc });
    } finally {
      finish();
    }
  }
  dragging = false;
  endDrag = () => {
    if (!this.dragging) return;
    this.dragging = false;
    void this.flush();
  };
  flush = async () => {
    if (this.writing || !this.pending.size) return;
    clearTimeout(this.timer);
    this.writing = true;
    this.saveError = "";
    this.notify();
    try {
      while (this.pending.size && !this.dragging)
        await this.send(this.pending.values().next().value!);
      this.saved = true;
    } catch (e) {
      this.saveError = message(e);
    } finally {
      this.writing = false;
      this.notify();
    }
  };
  async task(label: string, work: () => Promise<void>) {
    if (this.activity) return;
    this.error = "";
    this.activity = label;
    this.notify();
    try {
      await work();
    } catch (e) {
      this.error = message(e);
    } finally {
      this.activity = "";
      this.notify();
      void this.meter();
    }
  }
}
