import type { balance } from "../../../shared/annual/money";
import {
  kinds,
  type Entry,
  type Book,
  type Change,
  type Kind,
  type Goal,
} from "../../../shared/annual/model";
export type Show = (
  kind: Kind,
  existing?: Entry,
  goal?: Goal,
  defaults?: Partial<Entry>,
) => void;
export type Save = (cmd: Change) => Promise<boolean>;
export type Context = {
  book: Book;
  totals: ReturnType<typeof balance>;
  show: Show;
  inspect: (e: Entry) => void;
};
export const countLabels: Partial<Record<Goal["mode"], string>> = {
  members: "عضوية",
  collection: "قطعة",
  team: "موظف",
  platforms: "منصة",
  steps: "مهمة",
};
export const number = (n: bigint | number) => n.toLocaleString("en-US");
export function units(v: string | bigint) {
  const n = BigInt(v),
    a = n < 0n ? -n : n;
  return (
    (n < 0n ? "-" : "") +
    String(a / 100n) +
    (a % 100n ? "." + String(a % 100n).padStart(2, "0") : "")
  );
}
export const moneyNumber = (n: bigint | string) =>
  units(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
export const mad = (n: bigint | string) => moneyNumber(n) + " درهم";
export const photoUrl = (id: string) => "/api/annual/image/" + id;
export const display = (e: Entry) => e.name ?? e.category ?? kinds[e.kind];
export const title = (e: Entry, rows: Entry[]) => {
  const ref = rows.find((r) => r.id === e.ref);
  return [kinds[e.kind], e.name ?? ref?.name ?? e.category]
    .filter(Boolean)
    .join(" · ");
};
export async function encodeImage(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  )
    throw new Error("اختر صورة JPG أو PNG أو WebP حتى 12 ميغابايت.");
  const img = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.7, 0.54]) {
      const encoded = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (encoded && encoded.length <= 960000) return encoded;
    }
    throw new Error("اختر صورة أصغر.");
  } finally {
    img.close();
  }
}

const dayCount = new Intl.NumberFormat("ar-u-nu-latn", {
  style: "unit",
  unit: "day",
  unitDisplay: "long",
});

export function alertTiming(date: string, today: string) {
  if (date.length === 7)
    return date === today.slice(0, 7) ? "هذا الشهر" : "الشهر المقبل";
  // Both are Moroccan civil dates. Compare date-only values across clock changes.
  const days = (Date.parse(date) - Date.parse(today)) / 86400000;
  if (!days) return "الموعد اليوم";
  const count = Math.abs(days);
  const duration = count === 2 ? "يومين" : dayCount.format(count);
  return (days < 0 ? "متأخر منذ " : "الموعد القادم بعد ") + duration;
}
