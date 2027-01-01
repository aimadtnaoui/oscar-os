import { z } from "zod";
import { uuid } from "./vault.js";

export const styles = [
  "smart",
  "grid",
  "masonry",
  "editorial",
  "journal",
] as const;
export type Style = (typeof styles)[number];
export const albumLimit = 500;
const unit = z.number().min(0).max(1);
const crop = z.strictObject({
  x: unit,
  y: unit,
  zoom: z.number().min(1).max(5),
});
export type Crop = z.infer<typeof crop>;
const dimension = z.int().positive().max(1000000);
export const albumPhoto = z.strictObject({
  id: uuid,
  thumb: uuid,
  preview: uuid,
  name: z.string().max(255),
  width: dimension.optional(),
  height: dimension.optional(),
  date: z.iso.date().optional(),
  caption: z.string().max(400).optional(),
  hidden: z.boolean().optional(),
  trash: z.boolean().optional(),
  crops: z.partialRecord(z.enum(styles), crop).optional(),
  digest: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type AlbumPhoto = z.infer<typeof albumPhoto>;
export const period = z.strictObject({
  year: z.int().min(2024).max(9999),
  month: z.int().min(1).max(12),
});
export const albumSchema = period
  .extend({
    mode: z.enum(styles),
    featured: uuid.optional(),
    captions: z.boolean(),
    photos: z.array(albumPhoto).max(albumLimit),
    // A retired PDF reference must not be imported again when opening this month.
    omitted: z.array(uuid).max(10000),
  })
  .refine(
    (d) =>
      new Set(d.photos.map((p) => p.id)).size === d.photos.length &&
      (!d.featured ||
        d.photos.some((p) => p.id === d.featured && !p.trash && !p.hidden)),
  );
export type Album = z.infer<typeof albumSchema>;
export const albumChange = z.strictObject({
  revision: z.int().nonnegative(),
  request: uuid,
  doc: albumSchema,
  purge: z.array(uuid).min(1).max(albumLimit).optional(),
});
export type AlbumChange = z.infer<typeof albumChange>;
export type AlbumRow = {
  doc: Album;
  revision: number;
  cleanupPending?: boolean;
};
export const albumKey = ({ year, month }: Pick<Album, "year" | "month">) =>
  "album-" + year + "-" + month;
export function emptyAlbum(year: number, month: number): Album {
  return {
    year,
    month,
    mode: "smart",
    captions: true,
    photos: [],
    omitted: [],
  };
}
