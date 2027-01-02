import { memory } from "./lease";
import { PrivateImage, PrivateDownload } from "./PrivateMedia";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDownToLine,
  FileText,
  ImagePlus,
  Paperclip,
  Replace,
  X,
} from "lucide-react";
import {
  maxFile,
  type Attachment,
  type Picture,
  type Media,
} from "../../../shared/vault";
import { putFile, Problem, type Shelf } from "./shelf";
const Reader = lazy(() => import("./Reader"));
export const imageTypes = "image/jpeg,image/png,image/webp,image/gif";
export const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((ok, fail) =>
    canvas.toBlob(
      (b) => (b ? ok(b) : fail(new Problem("تعذّر رسم الصورة."))),
      "image/jpeg",
      quality,
    ),
  );
export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function picture(
  file: File,
  send: (type: Media, blob: Blob) => Promise<string> = putFile,
  size?: (w: number, h: number) => void,
): Promise<Picture> {
  const media: Record<string, Media> = {
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const type = media[file.type];
  if (!type || !file.size || file.size > maxFile)
    throw new Problem("اختر صورة JPEG أو PNG أو WebP أو GIF حتى 50 MB.");
  const scope = memory();
  const upload = (type: Media, blob: Blob) => {
    if (scope !== memory()) throw new Problem("تغيّر القسم أثناء الرفع.");
    return send(type, blob);
  };
  const img = await createImageBitmap(file);
  try {
    size?.(img.width, img.height);
    const scale = async (edge: number) => {
      const canvas =
        size &&
        typeof OffscreenCanvas !== "undefined" &&
        typeof OffscreenCanvas.prototype.convertToBlob === "function"
          ? new OffscreenCanvas(1, 1)
          : document.createElement("canvas");
      const factor = Math.min(1, edge / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * factor));
      canvas.height = Math.max(1, Math.round(img.height * factor));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#161616";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out =
        canvas instanceof HTMLCanvasElement
          ? await jpeg(canvas, 0.84)
          : await canvas.convertToBlob({ type: "image/jpeg", quality: 0.84 });
      canvas.width = 0;
      return out;
    };
    const preview = await scale(1440),
      thumb =
        size && Math.max(img.width, img.height) <= 360
          ? preview
          : await scale(360);
    return {
      name: file.name,
      id: await upload(type, file),
      thumb: await upload("thumb", thumb),
      preview: await upload("preview", preview),
    };
  } finally {
    img.close();
  }
}
export function Picker({
  s,
  accept,
  multiple = false,
  children,
  take,
}: {
  s: Shelf;
  accept?: string;
  multiple?: boolean;
  children?: ReactNode;
  take: (file: File, index: number) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={!!s.activity}
        onClick={() => input.current?.click()}
      >
        {children ?? (
          <>
            <ImagePlus />
            إضافة صور
          </>
        )}
      </button>
      <input
        hidden
        type="file"
        ref={input}
        multiple={multiple}
        accept={accept}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length)
            void s.task("جارٍ رفع الملفات…", async () => {
              const scope = memory();
              for (const [i, file] of files.entries()) {
                if (scope !== memory())
                  throw new Problem("تغيّر القسم أثناء الرفع.");
                s.activity = "رفع " + (i + 1) + " من " + files.length;
                s.notify();
                await take(file, i);
              }
            });
        }}
      />
    </>
  );
}
export function Modal({
  compact,
  title,
  children,
  close,
}: {
  compact?: boolean;
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={compact ? "v-modal v-compact" : "v-modal"}
      ref={dialog}
      onCancel={close}
      aria-label={title}
    >
      <div className="v-line">
        <strong>{title}</strong>
        <button aria-label="إغلاق" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Photo({ p }: { p: Picture }) {
  const [full, set] = useState(false);
  return (
    <>
      <button className="v-thumb" onClick={() => set(true)}>
        <PrivateImage loading="lazy" file={p.thumb} alt={p.name} />
      </button>
      {full && (
        <Modal title={p.name} close={() => set(false)}>
          <PrivateDownload name={p.name} file={p.id}>
            تنزيل الأصل
          </PrivateDownload>
          <div className="v-original">
            <PrivateImage alt={p.name} file={p.id} />
          </div>
        </Modal>
      )}
    </>
  );
}
export function Files({
  s,
  files,
  update,
  currentCount,
  pdf = false,
}: {
  s: Shelf;
  files: Attachment[];
  currentCount: () => number;
  update: (fn: (prev: Attachment[]) => Attachment[]) => void;
  pdf?: boolean;
}) {
  const [reading, open] = useState<Attachment>();
  async function upload(file: File, old?: string) {
    const count = currentCount();
    if (!old && count >= (pdf ? 100 : 80))
      throw new Problem("وصلت إلى الحد الأقصى للمرفقات.");
    const isPDF = pdf || file.type === "application/pdf";
    const item = {
      name: file.name,
      id: await putFile(isPDF ? "pdf" : "attachment", file),
    };
    update((previous) =>
      old
        ? previous.map((f) => (f.id === old ? item : f))
        : [...previous, item],
    );
  }
  return (
    <div className="v-files">
      {files.map((f) => (
        <div className="v-line" key={f.id}>
          {pdf && (
            <button aria-label={"قراءة " + f.name} onClick={() => open(f)}>
              <FileText />
              قراءة
            </button>
          )}
          <input
            dir="auto"
            aria-label="اسم الملف"
            value={f.name}
            maxLength={255}
            onChange={(e) => {
              const name = e.target.value;
              update((prev) =>
                prev.map((p) => (p.id === f.id ? { ...p, name } : p)),
              );
            }}
          />
          <PrivateDownload aria-label="تنزيل الأصل" file={f.id} name={f.name}>
            <ArrowDownToLine />
          </PrivateDownload>
          {pdf && (
            <Picker
              s={s}
              accept="application/pdf"
              take={(file) => upload(file, f.id)}
            >
              <Replace />
              استبدال
            </Picker>
          )}
        </div>
      ))}
      <Picker
        s={s}
        multiple
        accept={pdf ? "application/pdf" : ""}
        take={(file) => upload(file)}
      >
        <Paperclip />
        {pdf ? "رفع كتاب PDF" : "إرفاق ملفات"}
      </Picker>
      {reading && (
        <Modal title={reading.name} close={() => open(undefined)}>
          <Suspense fallback="جارٍ فتح الكتاب…">
            <Reader file={reading} />
          </Suspense>
        </Modal>
      )}
    </div>
  );
}
