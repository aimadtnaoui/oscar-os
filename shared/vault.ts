import { z } from "zod";

// Count the persisted JSON, including escaped characters, filenames and geometry.
export const storyLimit = 256 * 1024;
export const recordLimit = (d: Doc) =>
  d.kind === "story" ? storyLimit : 65000;
export const recordBytes = (d: Doc) =>
  new TextEncoder().encode(JSON.stringify(d)).length;
export const capacity = 40_000_000_000;
export const maxFile = 50_000_000;
export const sections = z.enum([
  "moments",
  "security",
  "achievements",
  "vision",
  "ideas",
  "future",
]);
export type Section = z.infer<typeof sections>;
export const uuid = z.uuidv4().toLowerCase();
const year = z.int().min(1).max(9999);
const name = z.string().max(255);
const attachment = z.strictObject({ id: uuid, name });
const picture = attachment.extend({ thumb: uuid, preview: uuid });
export type Picture = z.infer<typeof picture>;
export type Attachment = z.infer<typeof attachment>;
const unit = z.number().min(0).max(1);
const position = { x: unit, y: unit };
const layer = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("photo"),
    id: uuid,
    ...position,
    w: unit.min(0.04),
    h: unit.min(0.04),
    zoom: z.number().min(1).max(5),
    panX: unit,
    panY: unit,
  }),
  z.strictObject({
    type: z.literal("text"),
    id: uuid,
    ...position,
    text: z.string().max(300),
    font: z.enum(["arabic", "serif", "modern"]),
    size: z.number().min(12).max(150),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
  }),
]);
export type Layer = z.infer<typeof layer>;
const art = {
  photos: z.array(picture).max(120),
  layers: z.array(layer).max(180),
};
export type Art = { photos: Picture[]; layers: Layer[] };
const library = z.enum(["moments", "vision"]);
const collection = z.enum(["ideas", "future"]);
const common = {
  id: uuid,
  title: name,
  description: z.string().max(12000),
  notes: z.string().max(12000),
  links: z.array(z.url({ protocol: /^https?$/ }).max(2048)).max(30),
  category: z.string().max(100),
};
export const stages = [
  "فكرة أولية",
  "قيد البحث",
  "جاهزة للتنفيذ",
  "قيد التنفيذ",
  "مكتملة",
];
export const priorities = ["منخفضة", "متوسطة", "عالية"];
const cipher = z
  .string()
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)
  .max(62000)
  .min(40);
export const achievementCategories = [
  "مالي",
  "شخصي",
  "مهني",
  "صحي",
  "أخرى",
] as const;
export const documentSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("volume"),
      library,
      year,
      cover: picture.optional(),
      pdfs: z.array(attachment).max(100),
    }),
    z.strictObject({
      kind: z.literal("story"),
      year: year.min(2024),
      month: z.int().min(1).max(12),
      story: z.string().max(storyLimit),
      ...art,
    }),
    z.strictObject({
      kind: z.literal("page"),
      year,
      id: uuid,
      title: name,
      ...art,
    }),
    z.strictObject({
      kind: z.literal("tags"),
      collection,
      labels: z.record(uuid, z.string().trim().min(1).max(80)),
    }),
    z.strictObject({
      kind: z.literal("idea"),
      ...common,
      stage: z.enum(["", ...stages]),
      priority: z.enum(["", ...priorities]),
      favorite: z.boolean(),
      archived: z.boolean(),
      pictures: z.array(picture).max(80),
      files: z.array(attachment).max(80),
    }),
    z.strictObject({
      kind: z.literal("achievement"),
      id: uuid,
      title: z.string().trim().min(1).max(150),
      day: z.iso
        .date()
        .refine((day) => day >= "2027-01-01" && day <= "2030-12-31"),
      category: z.enum(achievementCategories),
      important: z.boolean(),
      description: z.string().max(6000),
      pictures: z.array(picture).max(20),
      goal: uuid.optional(),
    }),
    z.strictObject({
      kind: z.literal("wish"),
      ...common,
      done: z.boolean(),
      picture: picture.optional(),
    }),
    z.strictObject({
      kind: z.literal("keys"),
      version: z.literal(2),
      salt: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
      passwordBox: cipher.length(124),
      recoveryBox: cipher.length(124),
      accessHash: z.string().regex(/^[0-9a-f]{64}$/),
      recoveryHash: z.string().regex(/^[0-9a-f]{64}$/),
    }),
    z.strictObject({ kind: z.literal("secret"), id: uuid, box: cipher }),
  ])
  .or(
    z.strictObject({
      kind: z.literal("keys"),
      version: z.literal(3),
      recoveryBox: cipher.length(124),
      accessHash: z.string().regex(/^[0-9a-f]{64}$/),
      recoveryHash: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  );
export type Doc = z.infer<typeof documentSchema>;
export type Of<K extends Doc["kind"]> = Extract<Doc, { kind: K }>;
const fileIds = z
  .array(uuid)
  .max(1024)
  .refine((ids) => new Set(ids).size === ids.length);
export const secretLinks = z.strictObject({
  before: fileIds,
  after: fileIds,
  discard: fileIds,
});
export type SecretLinks = z.infer<typeof secretLinks>;
export const saveInput = z.strictObject({
  withdraw: z.literal(true).optional(),
  doc: documentSchema,
  links: secretLinks.optional(),
  revision: z.int().nonnegative(),
  request: uuid,
});
export type Stored = { doc: Doc; revision: number; created: string };
export function section(d: Doc): Section {
  switch (d.kind) {
    case "volume":
      return d.library;
    case "story":
      return "moments";
    case "page":
      return "vision";
    case "tags":
      return d.collection;
    case "idea":
      return "ideas";
    case "achievement":
      return "achievements";
    case "wish":
      return "future";
    default:
      return "security";
  }
}
export function recordKey(d: Doc) {
  switch (d.kind) {
    case "volume":
      return d.library + "-" + d.year;
    case "story":
      return "story-" + d.year + "-" + d.month;
    case "tags":
      return "tags-" + d.collection;
    case "keys":
      return "keys";
    default:
      return d.kind + "-" + d.id;
  }
}
export const mediaSchema = z.enum([
  "jpeg",
  "png",
  "webp",
  "gif",
  "thumb",
  "preview",
  "pdf",
  "attachment",
  "sealed",
]);
export type Media = z.infer<typeof mediaSchema>;

export const secretAction = z.enum(["trash", "restore", "purge"]);
export type SecretAction = z.infer<typeof secretAction>;
export const moveInput = z.strictObject({
  action: secretAction,
  id: uuid,
  revision: z.int().positive(),
  request: uuid,
  files: fileIds,
});
