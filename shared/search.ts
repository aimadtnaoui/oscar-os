import { z } from "zod";

export const sections = {
  goals: "أهدافي",
  monthly: "الأهداف والمراجعات الشهرية",
  finance: "المالية",
  debts: "الديون",
  habits: "العادات",
  moments: "ذكرياتي",
  vision: "لوحة رؤيتي",
  ideas: "بنك أفكاري",
  future: "مستقبلي",
  reminders: "التذكيرات الشخصية",
} as const;
export type Section = keyof typeof sections;
export type Target = { section: Section; id: string; year?: number };
export type Hit = Target & { title: string; excerpt: string };
export const limit = 25;

export function fold(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}ـ]/gu, "")
    .replace(/ٱ/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16))
    .replace(/\s+/g, " ")
    .trim();
}
export const searchInput = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((q) => !!fold(q)),
  section: z.enum(Object.keys(sections) as Section[]).optional(),
  year: z.int().min(1).max(9999).optional(),
});
export type SearchInput = z.infer<typeof searchInput>;

type Text = { title: string; text: string };
function snippet(text: string, position: number) {
  // Map the normalized match back to the original, including Arabic marks.
  let start = 0;
  if (position > 35) {
    let n = 0;
    for (const char of text) {
      if (n >= position - 35) break;
      n += char === " " ? 1 : fold(char).length;
      start += char.length;
    }
  }
  return (
    (start ? "…" : "") +
    text.slice(start, start + 150) +
    (text.length > start + 150 ? "…" : "")
  );
}

// Keep only a small ranked window. Never materialize an index or retain source objects.
export function ranking<T extends { id: string }>(query: string) {
  const phrase = fold(query);
  const words = phrase.split(" ");
  const best: { score: number; hit: T & { title: string; excerpt: string } }[] =
    [];
  function add(target: T, { title, text }: Text) {
    if (!phrase) return;
    const head = fold(title);
    const body = fold(text);
    let score =
      head === phrase
        ? 100
        : head.startsWith(phrase)
          ? 75
          : head.includes(phrase)
            ? 55
            : body.includes(phrase)
              ? 25
              : 0;
    let pos = Infinity;
    for (const w of words) {
      if (head.includes(w)) score += 3;
      else if (!body.includes(w)) return;
      const i = body.indexOf(w);
      if (i >= 0) pos = Math.min(pos, i);
    }
    const index = best.findIndex((r) => score > r.score);
    if (index < 0 && best.length >= limit) return;
    const hit = {
      ...target,
      title: title.slice(0, 255),
      excerpt: snippet(
        text.replace(/\s+/g, " ").trim(),
        isFinite(pos) ? pos : 0,
      ),
    };
    best.splice(index < 0 ? best.length : index, 0, { score, hit });
    if (best.length > limit) best.pop();
  }
  return { add, results: () => best.map((r) => r.hit) };
}
