import { PrivateImage } from "./PrivateMedia";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowDownToLine, ArrowUp, Trash2, Type } from "lucide-react";
import type { Layer, Of } from "../../../shared/vault";
import { Problem, type Shelf } from "./shelf";
import { Modal, picture, Picker, imageTypes, Photo, download } from "./media";
import { clamp, fonts, layout, renderArt } from "./art";

type CanvasDoc = Of<"story"> | Of<"page">;
const pct = (n: number) => n * 100 + "%";
export function Collage({ s, doc }: { s: Shelf; doc: CanvasDoc }) {
  const [chosen, pick] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => s.endDrag, [s]);
  const drag = useRef<{
    layer: Layer;
    x: number;
    y: number;
    resize: boolean;
  } | null>(null);
  const { layers, photos } = doc;
  const selected = layers.find((l) => l.id === chosen);
  function put(next: Layer[]) {
    if (next.length > 180) {
      s.report("وصلت اللوحة إلى الحد الأقصى للعناصر.");
      return;
    }
    s.change({ ...s.latest(doc), layers: next });
  }
  function replace(layer: Layer) {
    put(s.latest(doc).layers.map((l) => (l.id === layer.id ? layer : l)));
  }
  function move(e: PointerEvent) {
    if (!drag.current) return;
    const { layer, x, y, resize } = drag.current;
    const rect = frame.current!.getBoundingClientRect();
    const dx = (e.clientX - x) / rect.width,
      dy = (e.clientY - y) / rect.height;
    if (layer.type === "text")
      replace({ ...layer, x: clamp(layer.x + dx), y: clamp(layer.y + dy) });
    else if (resize)
      replace({
        ...layer,
        w: clamp(layer.w + dx, 0.04, 1 - layer.x),
        h: clamp(layer.h + dy, 0.04, 1 - layer.y),
      });
    else
      replace({
        ...layer,
        x: clamp(layer.x + dx, 0, 1 - layer.w),
        y: clamp(layer.y + dy, 0, 1 - layer.h),
      });
  }
  function swap(a: string, b: string) {
    if (!a || a === b || !layers.some((l) => l.id === a && l.type === "photo"))
      return;
    put(
      layers.map((l) =>
        l.type === "photo"
          ? { ...l, id: l.id === a ? b : l.id === b ? a : l.id }
          : l,
      ),
    );
  }
  async function add(file: File) {
    if (s.latest(doc).layers.length >= 180)
      throw new Problem("وصلت اللوحة إلى الحد الأقصى للعناصر.");
    if (s.latest(doc).photos.length >= 120)
      throw new Problem("وصلت هذه الصفحة إلى 120 صورة.");
    const p = await picture(file);
    const current = s.latest(doc);
    const updated = [...current.photos, p];
    const hasCustom =
      current.layers.some((l) => l.type === "text") ||
      current.layers.length !== current.photos.length ||
      JSON.stringify(current.layers) !==
        JSON.stringify(layout(current.photos.map((a) => a.id)));
    const next = hasCustom
      ? [
          ...current.layers,
          { ...layout([p.id])[0]!, x: 0.3, y: 0.25, w: 0.4, h: 0.5 },
        ]
      : layout(updated.map((a) => a.id));
    s.change({ ...current, photos: updated, layers: next });
  }
  const [pending, confirmTemplate] = useState<string>();
  function template(mode: string) {
    if (layers.length) confirmTemplate(mode);
    else apply(mode);
  }
  function apply(mode: string) {
    confirmTemplate(undefined);
    const ids = layers.filter((l) => l.type === "photo").map((l) => l.id);
    put([
      ...layout([...new Set([...ids, ...photos.map((p) => p.id)])], mode),
      ...layers.filter((l) => l.type === "text"),
    ]);
  }
  return (
    <div className="v-collage">
      {pending && (
        <Modal
          compact
          title="إعادة ترتيب الصور"
          close={() => confirmTemplate(undefined)}
        >
          <p>
            هل تريد إعادة ترتيب الصور وضبط القص؟ ستبقى النصوص والأصول محفوظة.
          </p>
          <div className="v-tools">
            <button className="v-gold" onClick={() => apply(pending)}>
              تطبيق الترتيب
            </button>
            <button onClick={() => confirmTemplate(undefined)}>إلغاء</button>
          </div>
        </Modal>
      )}
      <div className="v-tools">
        <Picker s={s} multiple accept={imageTypes} take={add} />
        {doc.kind === "page" && (
          <button
            onClick={() => {
              const id = crypto.randomUUID();
              put([
                ...layers,
                {
                  type: "text",
                  id,
                  x: 0.5,
                  y: 0.5,
                  color: "#ffffff",
                  text: "رؤيتي",
                  font: "arabic",
                  size: 62,
                },
              ]);
              pick(id);
            }}
          >
            <Type />
            نص
          </button>
        )}
        {!!photos.length && (
          <>
            <button onClick={() => template("balanced")}>شبكة</button>
            <button onClick={() => template("lead")}>صورة بارزة</button>
            <button onClick={() => template("strip")}>شريط</button>
          </>
        )}
        {!!layers.length && (
          <button
            onClick={() =>
              void s.task("تجهيز الصورة…", async () =>
                download(await renderArt(doc), "Oscar-" + doc.year + ".jpg"),
              )
            }
          >
            <ArrowDownToLine />
            صورة عالية الجودة
          </button>
        )}
      </div>
      {(!!layers.length || doc.kind === "page") && (
        <div
          className="v-stage"
          dir="ltr"
          ref={frame}
          onPointerMove={move}
          onPointerUp={() => {
            drag.current = null;
            s.endDrag();
          }}
          onPointerCancel={() => {
            drag.current = null;
            s.endDrag();
          }}
          onPointerDown={() => pick("")}
        >
          {!layers.length && <div className="v-blank">ابدأ بصورة أو نص</div>}
          {layers.map((l) => (
            <button
              key={l.id}
              className={"v-layer " + l.type}
              aria-pressed={chosen === l.id}
              style={{
                left: pct(l.x),
                top: pct(l.y),
                ...(l.type === "photo"
                  ? { width: pct(l.w), height: pct(l.h) }
                  : {
                      color: l.color,
                      fontFamily: fonts[l.font],
                      fontSize: l.size / 12 + "cqw",
                    }),
              }}
              onClick={() => pick(l.id)}
              onPointerDown={(e) => {
                e.stopPropagation();
                pick(l.id);
                e.currentTarget.setPointerCapture(e.pointerId);
                s.dragging = true;
                drag.current = {
                  layer: l,
                  x: e.clientX,
                  y: e.clientY,
                  resize:
                    e.target instanceof HTMLElement &&
                    e.target.hasAttribute("data-resize"),
                };
              }}
              onLostPointerCapture={() => {
                drag.current = null;
                s.endDrag();
              }}
            >
              {l.type === "photo" ? (
                <>
                  <PrivateImage
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    alt="صورة على اللوحة"
                    file={photos.find((p) => p.id === l.id)!.preview}
                    style={{
                      objectPosition: pct(l.panX) + " " + pct(l.panY),
                      transformOrigin: pct(l.panX) + " " + pct(l.panY),
                      transform: "scale(" + l.zoom + ")",
                    }}
                  />
                  {chosen === l.id && <i data-resize />}
                </>
              ) : (
                <span dir="auto">{l.text}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {selected && (
        <div className="v-tools v-controls">
          {selected.type === "text" ? (
            <>
              <input
                aria-label="نص اللوحة"
                maxLength={300}
                value={selected.text}
                onChange={(e) => replace({ ...selected, text: e.target.value })}
              />
              <select
                aria-label="الخط"
                value={selected.font}
                onChange={(e) =>
                  replace({
                    ...selected,
                    font: e.target.value as keyof typeof fonts,
                  })
                }
              >
                <option value="arabic">عربي</option>
                <option value="modern">حديث</option>
                <option value="serif">كلاسيكي</option>
              </select>
              <input
                aria-label="لون النص"
                type="color"
                value={selected.color}
                onChange={(e) =>
                  replace({ ...selected, color: e.target.value })
                }
              />
              <input
                aria-label="حجم النص"
                type="range"
                min="12"
                max="150"
                value={selected.size}
                onChange={(e) =>
                  replace({ ...selected, size: +e.target.value })
                }
              />
            </>
          ) : (
            (["zoom", "panX", "panY"] as const).map((k, i) => (
              <label key={k}>
                {["تكبير وقص", "أفقي", "عمودي"][i]}
                <input
                  type="range"
                  min={i ? 0 : 1}
                  max={i ? 1 : 5}
                  step=".01"
                  value={selected[k]}
                  onChange={(e) =>
                    replace({ ...selected, [k]: +e.target.value })
                  }
                />
              </label>
            ))
          )}
          <button
            onClick={() =>
              put([...layers.filter((l) => l !== selected), selected])
            }
          >
            <ArrowUp />
            للأمام
          </button>
          <button onClick={() => put(layers.filter((l) => l !== selected))}>
            <Trash2 />
            إزالة من اللوحة
          </button>
        </div>
      )}
      {!!photos.length && (
        <>
          <p className="v-help">
            حرّك الصور على اللوحة واسحب الزاوية لتغيير الحجم. اسحب مصغرة فوق أخرى
            لتبديل موضعيهما، واضغط عليها لفتح الأصل.
          </p>
          <div className="v-strip">
            {photos.map((p) => (
              <div
                key={p.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", p.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (layers.some((l) => l.id === p.id))
                    swap(e.dataTransfer.getData("text/plain"), p.id);
                }}
              >
                <Photo p={p} />
                {!layers.some((l) => l.id === p.id) ? (
                  <button
                    onClick={() =>
                      put([
                        ...layers,
                        {
                          ...layout([p.id])[0]!,
                          x: 0.2,
                          y: 0.2,
                          w: 0.6,
                          h: 0.6,
                        },
                      ])
                    }
                  >
                    إدراج
                  </button>
                ) : (
                  selected?.type === "photo" &&
                  selected.id !== p.id && (
                    <button onClick={() => swap(selected.id, p.id)}>
                      تبديل
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
