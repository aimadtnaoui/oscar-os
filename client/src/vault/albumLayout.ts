import type { Style, AlbumPhoto } from "../../../shared/album";

type Box = { right: number; top: number; width: number; height: number };
export function ratio(p: Pick<AlbumPhoto, "width" | "height">) {
  return p.width && p.height ? p.width / p.height : 1;
}
// Coordinates are relative to the inline start in RTL. Each algorithm owns
// disjoint rows or columns. The album never persists screen coordinates.
export function layout(
  mode: Style,
  width: number,
  photos: Pick<AlbumPhoto, "width" | "height">[],
) {
  const boxes: Box[] = [];
  const n = photos.length;
  const gap = width < 560 ? 5 : 9;
  const cols = Math.min(n, Math.max(2, Math.min(5, Math.round(width / 220))));
  let top = 0;
  if (!n || width < 60) return { boxes, height: 0 };
  const ratios = photos.map((p) => Math.max(0.45, Math.min(2.5, ratio(p))));
  const add = (right: number, y: number, w: number, h: number) =>
    boxes.push({ right, top: y, width: w, height: h });
  if (mode === "grid" || mode === "masonry") {
    const heights = Array<number>(cols).fill(0);
    const w = (width - gap * (cols - 1)) / cols;
    for (const r of ratios) {
      const i = heights.indexOf(Math.min(...heights));
      const h = mode === "grid" ? w : w / r;
      add(i * (w + gap), heights[i]!, w, h);
      heights[i] = heights[i]! + h + gap;
    }
    top = Math.max(...heights);
  } else if (mode === "journal") {
    for (const r of ratios) {
      const h = Math.min(width / r, Math.min(580, width * 1.32));
      add(0, top, width, h);
      top += h + gap;
    }
  } else {
    let first = 0;
    if (mode === "editorial") {
      while (n - first >= 3) {
        const h = Math.min(540, width * 0.83);
        const lead = (width - gap) * 0.62;
        const side = width - gap - lead;
        const reverse = first % 6 !== 0;
        add(reverse ? side + gap : 0, top, lead, h);
        for (const y of [top, top + (h + gap) / 2])
          add(reverse ? 0 : lead + gap, y, side, (h - gap) / 2);
        top += h + gap;
        first += 3;
      }
    }
    // Optimal justified rows. Consider the next six neighbours so a run of
    // portraits can share a row without stranding the last photo.
    const target = Math.min(300, width * 0.57, Math.max(172, width / 3.4));
    const costs: number[] = [];
    const counts: number[] = [];
    costs[n] = 0;
    for (let i = n - 1; i >= first; i--) {
      let sum = 0;
      costs[i] = Infinity;
      for (let k = 1; k <= Math.min(6, n - i); k++) {
        sum += ratios[i + k - 1]!;
        const ideal = (width - (k - 1) * gap) / sum;
        const cost = Math.log(ideal / target) ** 2 + costs[i + k]!;
        if (cost < costs[i]!) {
          costs[i] = cost;
          counts[i] = k;
        }
      }
    }
    for (let i = first; i < n; i += counts[i]!) {
      const row = ratios.slice(i, i + counts[i]!);
      const scale =
        (width - (row.length - 1) * gap) / row.reduce((a, b) => a + b, 0);
      const h = Math.min(scale, width * 1.25, 600);
      let right = 0;
      for (const r of row) {
        add(right, top, r * scale, h);
        right += r * scale + gap;
      }
      top += h + gap;
    }
  }
  return { boxes, height: top - gap };
}
