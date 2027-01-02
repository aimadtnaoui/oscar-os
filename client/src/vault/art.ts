import type { Art, Layer } from "../../../shared/vault";
import { mediaBlob } from "./PrivateMedia";
import { jpeg } from "./media";
import { memory } from "./lease";

export const fonts = {
  arabic: '"IBM Plex Sans Arabic"',
  modern: '"Manrope Variable", "IBM Plex Sans Arabic"',
  serif: "Georgia, serif",
};
export const clamp = (n: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, n));
export function layout(
  ids: string[],
  mode = "balanced",
): Extract<Layer, { type: "photo" }>[] {
  const featured = mode === "lead" && ids.length > 1;
  const n = ids.length - Number(featured);
  const cols =
    mode === "strip"
      ? Math.min(7, n)
      : Math.ceil(Math.sqrt(n * (featured ? 0.75 : 1.35)));
  const rows = Math.ceil(n / cols);
  const width = featured ? 0.46 : 1;
  const gap = n > 65 ? 0.002 : 0.006;
  return ids.map((id, i) => {
    const k = i - Number(featured);
    const row = Math.floor(k / cols);
    const count = Math.min(cols, n - row * cols);
    const w = k < 0 ? 1 - width : width / count;
    return {
      type: "photo",
      id,
      x: (k < 0 ? width : width - ((k % cols) + 1) * w) + gap,
      y: (k < 0 ? 0 : row / rows) + gap,
      w: w - gap * 2,
      h: (k < 0 ? 1 : 1 / rows) - gap * 2,
      zoom: 1,
      panX: 0.5,
      panY: 0.5,
    };
  });
}
export async function renderArt(art: Art) {
  const grant = memory();
  const check = () => {
    if (grant !== memory()) throw new Error("MOMENTS locked");
  };
  const canvas = document.createElement("canvas");
  canvas.width = 3000;
  canvas.height = 2000;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(2.5, 2.5);
  ctx.fillStyle = "#151515";
  ctx.fillRect(0, 0, 1200, 800);
  ctx.imageSmoothingQuality = "high";
  try {
    await document.fonts.ready;
    for (const layer of art.layers) {
      check();
      const x = layer.x * 1200,
        y = layer.y * 800;
      if (layer.type === "text") {
        ctx.font = "600 " + layer.size + "px " + fonts[layer.font];
        ctx.textBaseline = "middle";
        ctx.textAlign = "center";
        ctx.direction = /[\u0600-\u06ff]/.test(layer.text) ? "rtl" : "ltr";
        ctx.fillStyle = layer.color;
        ctx.fillText(layer.text, x, y);
      } else {
        const original = new Image();
        original.src = URL.createObjectURL(await mediaBlob(layer.id));
        try {
          await original.decode();
        } finally {
          URL.revokeObjectURL(original.src);
        }
        const w = layer.w * 1200,
          h = layer.h * 800;
        const ratio =
          Math.max(w / original.naturalWidth, h / original.naturalHeight) *
          layer.zoom;
        const sw = w / ratio,
          sh = h / ratio;
        ctx.drawImage(
          original,
          (original.naturalWidth - sw) * layer.panX,
          (original.naturalHeight - sh) * layer.panY,
          sw,
          sh,
          x,
          y,
          w,
          h,
        );
        original.removeAttribute("src");
      }
    }
    const image = await jpeg(canvas, 0.96);
    check();
    return image;
  } finally {
    canvas.width = 0;
  }
}
