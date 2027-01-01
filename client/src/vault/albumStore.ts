import { useState, useEffect } from "react";
import {
  albumKey,
  albumLimit,
  type Album,
  type AlbumPhoto,
  type AlbumRow,
  type AlbumChange,
} from "../../../shared/album";
import { localDay } from "../../../shared/discipline";
import { maxFile, type Of } from "../../../shared/vault";
import { memory } from "./lease";
import { Blocked, conflict } from "../history/engine";
import { api, Problem, message, type Shelf } from "./shelf";
import { picture } from "./media";

type Story = Of<"story">;
type Loaded = AlbumRow & { dates?: Record<string, string> };
const listeners = new Set<(row: AlbumRow) => void>();
export function useAlbums(enabled: boolean) {
  const [keys, set] = useState<string[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const changes = new Map<string, boolean>();
    function update({ doc }: AlbumRow) {
      changes.set(albumKey(doc), !!doc.photos.length);
      set((prev) => merge(prev));
    }
    function merge(prev: string[]) {
      const result = new Set(prev);
      for (const [key, present] of changes)
        if (present) result.add(key);
        else result.delete(key);
      return [...result];
    }
    listeners.add(update);
    void api("/albums")
      .then((r) => r.json())
      .then((data) => {
        if (active) set(merge(data));
      })
      .catch(() => {
        /* Month loads independently. */
      });
    return () => {
      active = false;
      listeners.delete(update);
    };
  }, [enabled]);
  return keys;
}
async function load({
  year,
  month,
}: Pick<Story, "year" | "month">): Promise<Loaded> {
  return (await api("/albums/" + year + "/" + month)).json();
}
export function useAlbum(story: Story) {
  const [row, set] = useState<Loaded>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const { year, month } = story;
  useEffect(() => {
    let active = true;
    function update(next: Loaded) {
      if (active && next.doc.year === year && next.doc.month === month) {
        set((prev) => (prev && prev.revision > next.revision ? prev : next));
        fail(false);
      }
    }
    listeners.add(update);
    void load({ year, month })
      .then(update)
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
      listeners.delete(update);
    };
  }, [year, month, attempt]);
  return { row, failed, retry: () => retry(attempt + 1) };
}
// PDF originals remain owned by the legacy story. Import by reference only.
export function includeBook(row: Loaded, story: Story): AlbumRow {
  const { doc } = row;
  const seen = new Set([...doc.omitted, ...doc.photos.map((p) => p.id)]);
  const extra = story.photos
    .filter((p) => !seen.has(p.id))
    .slice(0, albumLimit - doc.photos.length)
    .map((p) => {
      const layer = story.layers.find(
        (l) => l.type === "photo" && l.id === p.id,
      );
      const crop =
        layer?.type === "photo"
          ? { x: layer.panX, y: layer.panY, zoom: layer.zoom }
          : undefined;
      return {
        ...p,
        date: row.dates?.[p.id],
        crops: crop ? { smart: crop } : undefined,
      };
    });
  return extra.length
    ? {
        revision: row.revision,
        doc: { ...doc, photos: [...doc.photos, ...extra] },
      }
    : row;
}
async function post(change: AlbumChange) {
  const res = await api("/albums", {
    method: "POST",
    headers: { "X-Oscar": "1", "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  const row: AlbumRow = await res.json();
  listeners.forEach((fn) => fn(row));
  return row;
}
export async function save(before: AlbumRow, doc: Album, purge?: string[]) {
  const general = memory()!.timeline;
  const finish = general.begin();
  const scope = albumKey(doc);
  try {
    const row = await post({
      doc,
      revision: before.revision,
      request: crypto.randomUUID(),
      purge,
    });
    if (purge) general.forget(scope);
    else
      finish({
        scope,
        before: before.revision,
        after: row.revision,
        async run(redo, revision, request) {
          const target = redo ? row.doc : before.doc;
          // Keep uploads from later, already undone steps recoverable in the bin.
          const current = await load(target);
          const ids = new Set(target.photos.map((p) => p.id));
          const extra = current.doc.photos
            .filter((p) => !ids.has(p.id))
            .map((p) => ({ ...p, trash: true }));
          try {
            return (
              await post({
                doc: { ...target, photos: [...target.photos, ...extra] },
                revision,
                request,
              })
            ).revision;
          } catch (e) {
            if (e instanceof Problem && e.status === 409)
              throw new Blocked(conflict);
            throw e;
          }
        },
      });
    return row;
  } finally {
    finish();
  }
}
export type Job = { file: File; ids: Record<string, string>; error?: string };
const queues = new WeakMap<Shelf, Map<string, Job[]>>();
export function queue(s: Shelf, story: Story) {
  let map = queues.get(s);
  if (!map) {
    map = new Map();
    queues.set(s, map);
  }
  const key = albumKey(story);
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  return list;
}
async function digest(blob: Blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
async function uploadOne(job: Job, hash: string, advance: () => void) {
  let width = 0,
    height = 0;
  const photo = await picture(
    job.file,
    async (type, blob) => {
      const id = (job.ids[type] ??= crypto.randomUUID());
      await api("/files/" + type + "/" + id, {
        method: "PUT",
        body: blob,
        headers: {
          "X-Oscar": "1",
          "Content-Type": "application/octet-stream",
          "X-Oscar-Album": "1",
          "X-Oscar-Digest": blob === job.file ? hash : await digest(blob),
        },
      });
      advance();
      return id;
    },
    (w, h) => {
      width = w;
      height = h;
    },
  );
  return { ...photo, width, height, date: localDay(new Date()), digest: hash };
}
// Only one bitmap and one transfer at a time. Publish small batches atomically.
export async function upload(
  s: Shelf,
  story: Story,
  jobs: Job[],
  progress: (n: number) => void,
) {
  let duplicates = 0;
  const failed = queue(s, story);
  function reject(job: Job, e: unknown) {
    job.error = message(e);
    if (!failed.includes(job)) failed.push(job);
  }
  function done(job: Job) {
    const i = failed.indexOf(job);
    if (i >= 0) failed.splice(i, 1);
  }
  let row: AlbumRow;
  try {
    const latest = await load(story);
    listeners.forEach((fn) => fn(latest));
    row = includeBook(latest, story);
  } catch (e) {
    jobs.forEach((job) => reject(job, e));
    return duplicates;
  }
  const known = new Set(row.doc.photos.map((p) => p.digest));
  let batch: { photo: AlbumPhoto; job: Job }[] = [];
  for (const [i, job] of jobs.entries()) {
    s.activity = "رفع " + (i + 1) + " من " + jobs.length;
    s.notify();
    try {
      if (job.file.size > maxFile)
        throw new Problem("حجم الصورة يتجاوز 50 MB.");
      const hash = await digest(job.file);
      if (known.has(hash)) {
        duplicates++;
        done(job);
      } else {
        if (row.doc.photos.length + batch.length >= albumLimit)
          throw new Problem("الألبوم ممتلئ. راجع السلة.");
        let parts = 0;
        const photo = await uploadOne(job, hash, () =>
          progress((i + ++parts / 3) / jobs.length),
        );
        known.add(hash);
        batch.push({ photo, job });
      }
    } catch (e) {
      reject(job, e);
    }
    if (batch.length && (batch.length >= 12 || i === jobs.length - 1)) {
      try {
        row = await save(row, {
          ...row.doc,
          photos: [...row.doc.photos, ...batch.map((b) => b.photo)],
        });
        batch.forEach((b) => done(b.job));
        batch = [];
      } catch (e) {
        batch.forEach((b) => reject(b.job, e));
        jobs.slice(i + 1).forEach((j) => reject(j, e));
        return duplicates;
      }
    }
    progress((i + 1) / jobs.length);
  }
  return duplicates;
}
