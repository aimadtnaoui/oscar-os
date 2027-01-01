import { PrivateImage, PrivateDownload } from "./PrivateMedia";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  BookOpen,
  Check,
  CheckSquare,
  Columns3,
  Ellipsis,
  Eye,
  EyeOff,
  Grid2X2,
  ImagePlus,
  Images,
  LayoutDashboard,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import {
  albumKey,
  styles,
  type Album,
  type AlbumPhoto,
  type AlbumRow,
  type Crop,
} from "../../../shared/album";
import type { Of } from "../../../shared/vault";
import { useTarget } from "../search/navigation";
import { message, type Shelf } from "./shelf";
import { imageTypes, Modal } from "./media";
import {
  includeBook,
  queue,
  save,
  upload,
  useAlbum,
  type Job,
} from "./albumStore";
import { layout } from "./albumLayout";
import "./album.css";

const labels = {
  smart: "ذكي",
  grid: "شبكي",
  masonry: "متدرّج",
  editorial: "مجلة",
  journal: "يوميات",
};
const icons = {
  smart: Sparkles,
  grid: Grid2X2,
  masonry: Columns3,
  editorial: LayoutDashboard,
  journal: BookOpen,
};
const center = { x: 0.5, y: 0.5, zoom: 1 };
type Story = Of<"story">;
type Props = { s: Shelf; story: Story };
type Area = "active" | "hidden" | "bin";
function area(p: AlbumPhoto): Area {
  return p.trash ? "bin" : p.hidden ? "hidden" : "active";
}
function style(c: Crop = center) {
  const origin = c.x * 100 + "% " + c.y * 100 + "%";
  return {
    objectPosition: origin,
    transformOrigin: origin,
    transform: "scale(" + c.zoom + ")",
  };
}
function move(photos: AlbumPhoto[], id: string, position: number) {
  const list = photos.slice();
  const [p] = list.splice(
    list.findIndex((x) => x.id === id),
    1,
  );
  list.splice(position, 0, p!);
  return list;
}

export function MonthlyAlbum({ s, story }: Props) {
  const { row, failed, retry } = useAlbum(story);
  if (failed)
    return <button onClick={retry}>تعذّر فتح الألبوم · إعادة المحاولة</button>;
  if (!row) return <p role="status">جارٍ فتح الألبوم…</p>;
  return <Gallery story={story} s={s} row={includeBook(row, story)} />;
}

function Gallery({ s, story, row }: Props & { row: AlbumRow }) {
  const { doc } = row;
  const { mode, photos } = doc;
  const target = useTarget();
  const [editing, edit] = useState(() =>
    target?.id.startsWith(albumKey(doc) + "/")
      ? target.id.split("/")[1]
      : undefined,
  );
  const [view, show] = useState<Area>("active");
  const [selected, select] = useState<string[]>();
  const [confirm, ask] = useState<string[]>();
  const [error, warn] = useState("");
  const progress = useRef<HTMLProgressElement>(null);
  const [duplicates, skipped] = useState(0);
  const [width, resize] = useState(0);
  const [sizes, measure] = useState<Record<string, number>>({});
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const dragged = useRef("");
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize(Math.floor(entry.contentRect.width));
    });
    observer.observe(wrap.current!);
    return () => observer.disconnect();
  }, []);
  const busy = !!s.activity;
  const album = view === "active";
  const bin = view === "bin";
  const display = album ? mode : "grid";
  const visible = photos.filter((p) => area(p) === view);
  if (display === "editorial" && doc.featured)
    visible.sort(
      (a, b) => Number(b.id === doc.featured) - Number(a.id === doc.featured),
    );
  if (display === "journal")
    visible.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const { boxes, height } = layout(
    display,
    width,
    visible.map((p) =>
      !p.width && sizes[p.id] ? { width: sizes[p.id], height: 1 } : p,
    ),
  );
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      wrap.current?.animate([{ opacity: 0.45 }, { opacity: 1 }], {
        duration: 220,
      });
  }, [display]);
  const current = visible.find((p) => p.id === editing);
  const frame = boxes[visible.findIndex((p) => p.id === editing)];
  const failed = queue(s, story);
  function open(area: Area) {
    show(area);
    select(undefined);
    edit(undefined);
  }
  function change(next: Album, purge?: string[]) {
    warn("");
    void s.task("حفظ الألبوم…", async () => {
      try {
        const result = await save(row, next, purge);
        if (result.cleanupPending)
          warn("تم الحذف من الألبوم. تنظيف الملفات غير المشتركة قيد الانتظار.");
        edit(undefined);
        ask(undefined);
        select(undefined);
      } catch (e) {
        warn(message(e));
      }
    });
  }
  function patch(ids: string[], fields: Partial<AlbumPhoto>) {
    const list = photos.map((p) =>
      ids.includes(p.id) ? { ...p, ...fields } : p,
    );
    const featured = list.find(
      (p) => p.id === doc.featured && area(p) === "active",
    )?.id;
    change({ ...doc, photos: list, featured });
  }
  function actions(ids: string[]) {
    return (
      <>
        {bin ? (
          <button onClick={() => patch(ids, { trash: false })}>
            <RotateCcw />
            استرجاع
          </button>
        ) : (
          <button onClick={() => patch(ids, { hidden: album })}>
            {album ? <EyeOff /> : <Eye />}
            {album ? "إخفاء من الكولاج" : "إظهار في الكولاج"}
          </button>
        )}
        <button onClick={() => ask(ids)}>
          <Trash2 />
          {bin ? "حذف نهائي" : "نقل إلى السلة"}
        </button>
      </>
    );
  }
  function start(jobs: Job[]) {
    if (!jobs.length || busy) return;
    open("active");
    warn("");
    void s.task("رفع الصور…", async () => {
      skipped(0);
      const bar = progress.current!;
      bar.hidden = false;
      bar.value = 0;
      try {
        const duplicates = await upload(s, story, jobs, (n) => {
          bar.value = n;
        });
        skipped(duplicates);
      } finally {
        bar.hidden = true;
      }
    });
  }
  const chosen = visible
    .map((p) => p.id)
    .filter((id) => selected?.includes(id));
  return (
    <section className="ma-album" aria-label="ألبوم الشهر">
      <div className="ma-head">
        <h3>
          ألبوم الشهر <small>{photos.filter((p) => !p.trash).length}</small>
        </h3>
        <button
          disabled={busy}
          className="v-gold"
          onClick={() => input.current?.click()}
        >
          <ImagePlus />
          إضافة صور
        </button>
        <input
          hidden
          type="file"
          ref={input}
          accept={imageTypes}
          multiple
          onChange={(e) => {
            const jobs = Array.from(e.target.files ?? [], (file) => ({
              file,
              ids: {},
            }));
            e.target.value = "";
            start(jobs);
          }}
        />
      </div>
      <div className="ma-modes">
        {styles.map((key) => {
          const Icon = icons[key];
          return (
            <button
              key={key}
              disabled={busy}
              aria-pressed={album && mode === key}
              onClick={() => {
                open("active");
                if (mode !== key) change({ ...doc, mode: key });
              }}
            >
              <Icon />
              {labels[key]}
            </button>
          );
        })}
      </div>
      <div className="ma-bar">
        <button
          disabled={busy || !visible.length}
          aria-pressed={!!selected}
          onClick={() => select(selected ? undefined : [])}
        >
          <CheckSquare />
          {selected ? "إلغاء" : "تحديد"}
        </button>
        {!album && (
          <button onClick={() => open("active")}>
            <Images />
            الكولاج
          </button>
        )}
        {display === "journal" && (
          <button
            disabled={busy}
            aria-pressed={doc.captions}
            onClick={() => change({ ...doc, captions: !doc.captions })}
          >
            الوصف
          </button>
        )}
        <button aria-pressed={view === "hidden"} onClick={() => open("hidden")}>
          <EyeOff />
          المخفية {photos.filter((p) => area(p) === "hidden").length}
        </button>
        <button aria-pressed={bin} onClick={() => open("bin")}>
          <Trash2 />
          السلة {photos.filter((p) => p.trash).length}
        </button>
      </div>
      <progress hidden ref={progress} aria-label="تقدّم الرفع" max={1} />
      {!!duplicates && (
        <small>
          تم تجاوز {duplicates} من الصور المكرّرة. راجع الألبوم والمخفية والسلة.
        </small>
      )}
      {!!failed.length && (
        <details open className="ma-errors">
          <summary>تعذّر رفع {failed.length} من الصور</summary>
          <button disabled={busy} onClick={() => start([...failed])}>
            إعادة المحاولة
          </button>
          {failed.map((j, i) => (
            <p key={i}>
              <bdi>{j.file.name}</bdi> · {j.error}
            </p>
          ))}
        </details>
      )}
      {error && !current && !confirm && <p role="alert">{error}</p>}
      {selected && (
        <fieldset disabled={busy} className="ma-bulk">
          <button
            onClick={() =>
              select(
                chosen.length === visible.length
                  ? []
                  : visible.map((p) => p.id),
              )
            }
          >
            {chosen.length === visible.length ? "إلغاء الكل" : "تحديد الكل"} (
            {chosen.length})
          </button>
          {!!chosen.length && actions(chosen)}
        </fieldset>
      )}
      <div
        ref={wrap}
        className={"ma-wall ma-" + display}
        style={{ height: visible.length ? height : undefined }}
      >
        {!visible.length && (
          <div className="ma-empty">
            <Images />
            {bin
              ? "السلة فارغة"
              : album
                ? "أضف صورك لتبدأ حكاية الشهر"
                : "لا توجد صور مخفية"}
          </div>
        )}
        {boxes.map((box, i) => {
          const p = visible[i]!;
          const isSelected = chosen.includes(p.id);
          const reorder =
            album &&
            !busy &&
            !selected &&
            display !== "journal" &&
            !(display === "editorial" && doc.featured === p.id);
          return (
            <button
              className="ma-tile"
              key={p.id}
              style={box}
              disabled={busy}
              aria-label={(selected ? "تحديد " : "خيارات ") + p.name}
              aria-pressed={selected ? isSelected : undefined}
              draggable={reorder}
              onDragStart={(e) => {
                dragged.current = p.id;
                e.dataTransfer.setData("text/plain", "photo");
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                dragged.current = "";
              }}
              onDragOver={(e) => {
                if (reorder && dragged.current) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragged.current;
                if (
                  reorder &&
                  from &&
                  from !== p.id &&
                  visible.some((item) => item.id === from)
                )
                  change({
                    ...doc,
                    photos: move(photos, from, photos.indexOf(p)),
                  });
              }}
              onClick={() => {
                if (selected)
                  select(
                    isSelected
                      ? chosen.filter((id) => id !== p.id)
                      : [...chosen, p.id],
                  );
                else edit(p.id);
              }}
            >
              <PrivateImage
                loading="lazy"
                decoding="async"
                draggable={false}
                alt={p.name}
                file={box.width > 390 ? p.preview : p.thumb}
                style={style(p.crops?.[display])}
                onLoad={(e) => {
                  e.currentTarget.hidden = false;
                  e.currentTarget.parentElement?.classList.remove("ma-broken");
                  if (!p.width && !sizes[p.id]) {
                    const img = e.currentTarget;
                    const ratio = img.naturalWidth / img.naturalHeight;
                    measure((old) => ({ ...old, [p.id]: ratio }));
                  }
                }}
                onError={(e) => {
                  e.currentTarget.hidden = true;
                  e.currentTarget.parentElement?.classList.add("ma-broken");
                }}
              />
              <span className="ma-more">
                {selected ? isSelected ? <Check /> : null : <Ellipsis />}
              </span>
              {doc.featured === p.id && (
                <span className="ma-star" aria-label="الصورة المميزة">
                  <Star fill="currentColor" />
                </span>
              )}
              {display === "journal" && (
                <span className="ma-note">
                  <time dir="ltr">{p.date ?? "بدون تاريخ"}</time>
                  {doc.captions && p.caption && <bdi>{p.caption}</bdi>}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {confirm ? (
        <Modal
          title={bin ? "حذف نهائي" : "نقل إلى سلة المحذوفات"}
          close={() => ask(undefined)}
        >
          <p>
            {bin
              ? "لا يمكن التراجع عن الحذف النهائي. ستبقى الملفات المستخدمة في PDF أو أقسام أخرى محفوظة."
              : "يمكنك استرجاع الصور من السلة. لن يتغيّر كولاج PDF."}
          </p>
          <p>عدد الصور المحددة {confirm.length}</p>
          {error && <p role="alert">{error}</p>}
          <div className="ma-actions">
            <button disabled={busy} onClick={() => ask(undefined)}>
              إلغاء
            </button>
            <button
              disabled={busy}
              className="v-gold"
              onClick={() =>
                bin ? change(doc, confirm) : patch(confirm, { trash: true })
              }
            >
              {bin ? "تأكيد الحذف النهائي" : "تأكيد النقل"}
            </button>
          </div>
        </Modal>
      ) : (
        current &&
        frame && (
          <Editor
            key={current.id}
            doc={doc}
            photo={current}
            aspect={frame.width / frame.height}
            close={() => edit(undefined)}
            change={change}
            busy={busy}
            error={error}
          >
            {actions([current.id])}
          </Editor>
        )
      )}
    </section>
  );
}

function Editor({
  photo: p,
  doc,
  aspect,
  close,
  change,
  busy,
  error,
  children,
}: {
  photo: AlbumPhoto;
  doc: Album;
  aspect: number;
  close: () => void;
  change: (next: Album) => void;
  busy: boolean;
  error: string;
  children: React.ReactNode;
}) {
  const [full, zoom] = useState(false);
  const [crop, adjust] = useState(p.crops?.[doc.mode] ?? center);
  const [caption, describe] = useState(p.caption ?? "");
  const [date, when] = useState(p.date ?? "");
  const [star, feature] = useState(doc.featured === p.id);
  const active = doc.photos.filter((a) => area(a) === "active");
  const [order, position] = useState(String(active.indexOf(p) + 1));
  const bin = !!p.trash;
  function apply() {
    const photos = doc.photos.map((a) =>
      a === p
        ? {
            ...p,
            caption,
            date: date || undefined,
            crops: { ...p.crops, [doc.mode]: crop },
          }
        : a,
    );
    const destination = active[Number(order) - 1];
    const featured = star
      ? p.id
      : doc.featured === p.id
        ? undefined
        : doc.featured;
    change({
      ...doc,
      featured,
      photos: destination
        ? move(photos, p.id, doc.photos.indexOf(destination))
        : photos,
    });
  }
  return (
    <Modal title={p.name} close={close}>
      <div className="ma-actions">
        <button onClick={() => zoom(!full)}>
          <Eye />
          {full ? "رجوع" : "عرض الأصل"}
        </button>
        <PrivateDownload file={p.id} name={p.name}>
          <ArrowDownToLine />
          تحميل
        </PrivateDownload>
      </div>
      {full ? (
        <div className="v-original">
          <PrivateImage file={p.id} alt={p.name} />
        </div>
      ) : (
        <div className="ma-editor">
          <div
            className="ma-frame"
            style={{
              aspectRatio: aspect,
              width: "min(100%, " + aspect * 46 + "dvh)",
            }}
          >
            <PrivateImage style={style(crop)} file={p.preview} alt={p.name} />
          </div>
          <fieldset disabled={busy}>
            {!bin && !p.hidden && (
              <>
                <div className="ma-actions">
                  <button aria-pressed={star} onClick={() => feature(!star)}>
                    <Star />
                    صورة مميزة
                  </button>
                  <button onClick={() => adjust(center)}>
                    <RotateCcw />
                    إعادة ضبط
                  </button>
                </div>
                {(["zoom", "x", "y"] as const).map((key) => (
                  <label key={key}>
                    {{ x: "أفقي", y: "عمودي", zoom: "تكبير" }[key]}
                    <input
                      type="range"
                      dir="ltr"
                      min={key === "zoom" ? 1 : 0}
                      max={key === "zoom" ? 5 : 1}
                      step=".01"
                      value={crop[key]}
                      onChange={(e) =>
                        adjust({ ...crop, [key]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
                <label>
                  الترتيب
                  <input
                    type="number"
                    min="1"
                    max={active.length}
                    value={order}
                    onChange={(e) => position(e.target.value)}
                  />
                </label>
                {doc.mode === "journal" && (
                  <small>تُرتّب اليوميات حسب التاريخ أولًا.</small>
                )}
                <label>
                  التاريخ
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => when(e.target.value)}
                  />
                </label>
                <label>
                  الوصف
                  <input
                    value={caption}
                    maxLength={400}
                    onChange={(e) => describe(e.target.value)}
                  />
                </label>
                <button
                  className="v-gold"
                  disabled={!active[Number(order) - 1]}
                  onClick={apply}
                >
                  حفظ التعديلات
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="ma-actions">{children}</div>
          </fieldset>
        </div>
      )}
    </Modal>
  );
}
