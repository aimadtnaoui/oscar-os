import { memoryHeaders } from "./lease";
import { useState, useRef, useEffect } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Attachment } from "../../../shared/vault";
import { fileURL } from "./shelf";

GlobalWorkerOptions.workerSrc = worker;
export default function Reader({ file }: { file: Attachment }) {
  const [doc, set] = useState<PDFDocumentProxy>();
  const [page, go] = useState(1),
    [zoom, scale] = useState(1),
    [error, fail] = useState(false);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const job = getDocument({
      url: fileURL(file.id),
      httpHeaders: memoryHeaders(),
      useWasm: false,
      enableXfa: false,
    });
    let active = true;
    job.promise
      .then((d) => {
        if (active) set(d);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
      void job.destroy();
    };
  }, [file]);
  useEffect(() => {
    if (!doc) return;
    let active = true,
      cancel: () => void;
    const canvas = ref.current!;
    void doc
      .getPage(page)
      .then(async (p) => {
        if (!active) return;
        const base = p.getViewport({ scale: 1 });
        const width = Math.min(1100, canvas.parentElement!.clientWidth) * zoom;
        const viewport = p.getViewport({
          scale: Math.min(
            (width * 2) / base.width,
            Math.sqrt(8e6 / (base.width * base.height)),
          ),
        });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = width + "px";
        const render = p.render({ canvas, viewport });
        cancel = () => render.cancel();
        await render.promise;
        p.cleanup();
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
      cancel?.();
    };
  }, [doc, page, zoom]);
  return (
    <>
      {error ? (
        <p role="alert">تعذّر عرض هذا الملف. يمكنك تنزيل الأصل.</p>
      ) : (
        <>
          <div className="v-line">
            <button disabled={page <= 1} onClick={() => go(page - 1)}>
              السابقة
            </button>
            <b>
              {page} / {doc?.numPages ?? "…"}
            </b>
            <button
              disabled={!doc || page >= doc.numPages}
              onClick={() => go(page + 1)}
            >
              التالية
            </button>
            <button disabled={zoom >= 3} onClick={() => scale(zoom + 0.25)}>
              تكبير
            </button>
            <button disabled={zoom <= 0.5} onClick={() => scale(zoom - 0.25)}>
              تصغير
            </button>
          </div>
          <div className="v-reader">
            <canvas ref={ref} />
          </div>
        </>
      )}
    </>
  );
}
