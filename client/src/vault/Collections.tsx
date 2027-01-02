import { useTarget } from "../search/navigation";
import { useState } from "react";
import {
  SlidersHorizontal,
  Image,
  Archive,
  ArchiveRestore,
  Star,
  Check,
  Plus,
  ExternalLink,
  ImagePlus,
  X,
} from "lucide-react";
import { priorities, recordKey, stages, type Of } from "../../../shared/vault";
import { Modal, Files, imageTypes, Photo, picture, Picker } from "./media";
import { fileURL, Problem, type Shelf } from "./shelf";
const categories = {
  ideas: [
    "المشاريع",
    "أفكار الدخل",
    "المواقع والتطبيقات",
    "التسويق",
    "الأفكار الشخصية",
  ],
  future: [
    "السفر والأماكن",
    "الكتب",
    "الفيديوهات",
    "البودكاست",
    "التجارب",
    "التعلم والدورات",
    "المشتريات",
    "الأمنيات",
  ],
};
type Entry = Of<"idea"> | Of<"wish">;
function choices(list: string[]) {
  return list.map((x) => <option key={x}>{x}</option>);
}
function Detail({ s, d, tags }: { s: Shelf; d: Entry; tags: Of<"tags"> }) {
  const update = (
    change: Partial<
      Pick<Entry, "title" | "description" | "notes" | "category" | "links">
    >,
  ) => s.change({ ...d, ...change });
  const created = s.rows.get(recordKey(d))!.created;
  const custom = Object.hasOwn(tags.labels, d.category);
  const [editing, edit] = useState<"add" | "rename">();
  const [label, setLabel] = useState("");
  function begin(rename: boolean) {
    setLabel(rename ? (tags.labels[d.category] ?? "") : "");
    edit(rename ? "rename" : "add");
  }
  return (
    <div className="v-detail">
      {editing && (
        <Modal
          title={editing === "rename" ? "تعديل التصنيف" : "تصنيف جديد"}
          close={() => edit(undefined)}
          compact
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const value = label.trim();
              if (!value) return;
              const key =
                editing === "rename" ? d.category : crypto.randomUUID();
              s.change({ ...tags, labels: { ...tags.labels, [key]: value } });
              if (editing === "add") update({ category: key });
              edit(undefined);
            }}
          >
            <label>
              اسم التصنيف
              <input
                dir="auto"
                value={label}
                maxLength={80}
                required
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <div className="v-tools">
              <button className="v-gold" disabled={!label.trim()}>
                حفظ التصنيف
              </button>
              <button type="button" onClick={() => edit(undefined)}>
                إلغاء
              </button>
            </div>
          </form>
        </Modal>
      )}
      <div className="v-line">
        <small>
          {new Intl.DateTimeFormat("ar-MA", {
            dateStyle: "long",
            timeZone: "Africa/Casablanca",
          }).format(
            new Date(
              created.includes("T") ? created : created.replace(" ", "T") + "Z",
            ),
          )}
        </small>
        {d.kind === "idea" ? (
          <>
            <button
              aria-label="المفضلة"
              aria-pressed={d.favorite}
              onClick={() => s.change({ ...d, favorite: !d.favorite })}
            >
              <Star />
            </button>
            <button onClick={() => s.change({ ...d, archived: !d.archived })}>
              {d.archived ? (
                <>
                  <ArchiveRestore />
                  استعادة
                </>
              ) : (
                <>
                  <Archive />
                  أرشفة
                </>
              )}
            </button>
          </>
        ) : (
          <button
            aria-pressed={d.done}
            onClick={() => s.change({ ...d, done: !d.done })}
          >
            <Check />
            {d.done ? "تحقّقت" : "تحديد كمحقق"}
          </button>
        )}
      </div>
      <input
        aria-label="العنوان"
        className="v-title"
        dir="auto"
        value={d.title}
        maxLength={255}
        onChange={(e) => update({ title: e.target.value })}
      />
      <div className="v-tools">
        <select
          aria-label="التصنيف"
          value={d.category}
          onChange={(e) => update({ category: e.target.value })}
        >
          <option value="">دون تصنيف</option>
          {choices(categories[tags.collection])}
          {Object.entries(tags.labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button onClick={() => begin(false)}>تصنيف جديد</button>
        {custom && <button onClick={() => begin(true)}>تعديل التصنيف</button>}
        {d.kind === "idea" && (
          <>
            <select
              aria-label="الأولوية"
              value={d.priority}
              onChange={(e) => s.change({ ...d, priority: e.target.value })}
            >
              <option value="">دون أولوية</option>
              {choices(priorities)}
            </select>
            <select
              aria-label="المرحلة"
              value={d.stage}
              onChange={(e) => s.change({ ...d, stage: e.target.value })}
            >
              <option value="">دون مرحلة</option>
              {choices(stages)}
            </select>
          </>
        )}
      </div>
      <textarea
        dir="auto"
        aria-label="الوصف"
        placeholder="الوصف"
        maxLength={12000}
        value={d.description}
        onChange={(e) => update({ description: e.target.value })}
      />
      {d.links.map((url, i) => (
        <div className="v-line" key={i}>
          <a
            className="v-url"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            <ExternalLink />
            {url}
          </a>
          <button
            aria-label="إزالة الرابط"
            onClick={() => update({ links: d.links.filter((_, n) => n !== i) })}
          >
            <X />
          </button>
        </div>
      ))}
      {(d.kind === "idea" ? d.links.length < 30 : !d.links.length) && (
        <form
          className="v-line"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const link = form.elements.namedItem("link") as HTMLInputElement;
            const url = new URL(link.value);
            if (!["http:", "https:"].includes(url.protocol)) {
              link.setCustomValidity("استخدم رابط HTTP أو HTTPS");
              link.reportValidity();
              return;
            }
            update({ links: [...d.links, url.href] });
            form.reset();
          }}
        >
          <input
            name="link"
            type="url"
            dir="ltr"
            placeholder="https://"
            required
            maxLength={2048}
            onInput={(e) => e.currentTarget.setCustomValidity("")}
          />
          <button>
            <Plus />
            رابط
          </button>
        </form>
      )}
      <textarea
        dir="auto"
        aria-label="الملاحظات"
        placeholder="ملاحظات"
        value={d.notes}
        maxLength={12000}
        onChange={(e) => update({ notes: e.target.value })}
      />
      <div className="v-strip">
        {(d.kind === "idea" ? d.pictures : d.picture ? [d.picture] : []).map(
          (p) => (
            <Photo key={p.id} p={p} />
          ),
        )}
      </div>
      <Picker
        s={s}
        multiple={d.kind === "idea"}
        accept={imageTypes}
        take={async (file) => {
          if (d.kind === "idea" && s.latest(d).pictures.length >= 80)
            throw new Problem("وصلت إلى حد الصور لهذه الفكرة.");
          const p = await picture(file);
          const now = s.latest(d);
          s.change(
            now.kind === "idea"
              ? { ...now, pictures: [...now.pictures, p] }
              : { ...now, picture: p },
          );
        }}
      >
        <ImagePlus />
        {d.kind === "idea"
          ? "إضافة صور"
          : d.picture
            ? "استبدال الصورة"
            : "إضافة صورة"}
      </Picker>
      {d.kind === "idea" && (
        <Files
          s={s}
          files={d.files}
          currentCount={() => s.latest(d).files.length}
          update={(fn) => {
            const now = s.latest(d);
            s.change({ ...now, files: fn(now.files) });
          }}
        />
      )}
    </div>
  );
}
export function Collections({
  s,
  collection,
}: {
  s: Shelf;
  collection: "ideas" | "future";
}) {
  const [advanced, expand] = useState(false);
  const ideas = collection === "ideas";
  const target = useTarget();
  const initial =
    target?.section === collection
      ? s.list(ideas ? "idea" : "wish").find((d) => recordKey(d) === target.id)
      : undefined;
  const [id, set] = useState(initial?.id ?? ""),
    [q, search] = useState(""),
    [tag, filter] = useState(""),
    [status, show] = useState(
      initial?.kind === "idea" && initial.archived ? "المؤرشفة" : "",
    ),
    [stage, byStage] = useState(""),
    [priority, byPriority] = useState("");
  const tags = s.latest<Of<"tags">>({ kind: "tags", collection, labels: {} });
  const rows = (ideas ? s.list("idea") : s.list("wish"))
    .filter(
      (d) =>
        (!tag || tag === d.category) &&
        (d.kind === "idea"
          ? d.archived === (status === "المؤرشفة") &&
            (status !== "المفضلة" || d.favorite) &&
            (!stage || d.stage === stage) &&
            (!priority || d.priority === priority)
          : !status || d.done === (status === "محققة")) &&
        [d.title, d.description, d.notes, ...d.links]
          .join(" ")
          .toLowerCase()
          .includes(q.trim().toLowerCase()),
    )
    .sort((a, b) =>
      s.rows
        .get(recordKey(b))!
        .created.localeCompare(s.rows.get(recordKey(a))!.created),
    );
  const d = rows.find((r) => r.id === id) ?? rows[0];
  return (
    <>
      <form
        className="v-line v-quick"
        onSubmit={(e) => {
          e.preventDefault();
          const title = String(
            new FormData(e.currentTarget).get("title"),
          ).trim();
          if (!title) return;
          const id = crypto.randomUUID();
          const base = {
            title,
            id,
            category: tag,
            notes: "",
            description: "",
            links: [],
          };
          s.change(
            ideas
              ? {
                  ...base,
                  kind: "idea",
                  favorite: false,
                  archived: false,
                  priority: "",
                  stage: "",
                  pictures: [],
                  files: [],
                }
              : { ...base, kind: "wish", done: false },
          );
          e.currentTarget.reset();
          set(id);
          search("");
          show("");
          byStage("");
          byPriority("");
        }}
      >
        <input
          name="title"
          dir="auto"
          required
          maxLength={255}
          placeholder={ideas ? "فكرة جديدة…" : "أريد أن أجرّب…"}
        />
        <button className="v-gold">
          <Plus />
          إضافة
        </button>
      </form>
      <div className="v-tools v-filters" data-expanded={!ideas || advanced}>
        <input
          type="search"
          placeholder={ideas ? "بحث في الأفكار" : "بحث في الأمنيات"}
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        {ideas && (
          <button
            className="v-advanced"
            aria-expanded={advanced}
            onClick={() => expand(!advanced)}
          >
            <SlidersHorizontal />
            المرشحات{" "}
            {[tag, status, stage, priority].filter(Boolean).length || ""}
          </button>
        )}
        <select
          aria-label="حسب التصنيف"
          value={tag}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">كل التصنيفات</option>
          {choices(categories[collection])}
          {Object.entries(tags.labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          aria-label="حسب الحالة"
          value={status}
          onChange={(e) => show(e.target.value)}
        >
          <option value="">{ideas ? "النشطة" : "كل الحالات"}</option>
          {choices(ideas ? ["المفضلة", "المؤرشفة"] : ["محققة", "لم تتحقق"])}
        </select>
        {ideas && (
          <>
            <select
              aria-label="حسب المرحلة"
              value={stage}
              onChange={(e) => byStage(e.target.value)}
            >
              <option value="">كل المراحل</option>
              {choices(stages)}
            </select>
            <select
              aria-label="حسب الأولوية"
              value={priority}
              onChange={(e) => byPriority(e.target.value)}
            >
              <option value="">كل الأولويات</option>
              {choices(priorities)}
            </select>
          </>
        )}
      </div>
      {d ? (
        <div className="v-split">
          <div className="v-list">
            {rows.map((r) => {
              const photo = r.kind === "wish" ? r.picture : r.pictures[0];
              return (
                <button
                  key={r.id}
                  aria-pressed={d === r}
                  onClick={() => set(r.id)}
                >
                  {!photo && r.kind === "wish" && <Image aria-hidden="true" />}
                  {photo && (
                    <img loading="lazy" alt="" src={fileURL(photo.thumb)} />
                  )}
                  <span dir="auto">
                    {r.title || "بلا عنوان"}
                    <small>
                      {tags.labels[r.category] ?? r.category}
                      {r.kind === "wish" &&
                        (r.done ? " · محققة" : " · لم تتحقق")}
                    </small>
                  </span>
                  {r.kind === "idea"
                    ? r.favorite && <Star />
                    : r.done && <Check />}
                </button>
              );
            })}
          </div>
          <Detail key={d.id} s={s} d={d} tags={tags} />
        </div>
      ) : (
        <p className="v-blank">لا توجد عناصر هنا</p>
      )}
    </>
  );
}
