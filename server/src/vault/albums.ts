import { localDay } from "../../../shared/discipline.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  albumKey,
  albumSchema,
  emptyAlbum,
  type AlbumChange,
  type Album,
  type AlbumRow,
  type AlbumPhoto,
} from "../../../shared/album.js";
import { requireVault, removeAlbumFile } from "./files.js";
import { documentSchema } from "../../../shared/vault.js";

type Connection = PoolConnection;
async function rows(c: Connection, q: string, args: (string | number)[] = []) {
  return (await c.execute<RowDataPacket[]>(q, args))[0];
}
function decode(payload: unknown) {
  return typeof payload === "string" ? JSON.parse(payload) : payload;
}
function placeholders(ids: string[]) {
  return ids.map(() => "?").join(",");
}
const ids = (p: AlbumPhoto) => [p.id, p.thumb, p.preview];
export async function albumIndex(c: Connection) {
  const list = await rows(
    c,
    "SELECT record_key FROM vault_records WHERE section_name='album' AND JSON_LENGTH(payload,'$.photos')>0",
  );
  return list.map((r) => r.record_key as string);
}
export async function readAlbum(c: Connection, year: number, month: number) {
  const key = albumKey({ year, month });
  const [r] = await rows(
    c,
    "SELECT revision,payload FROM vault_records WHERE section_name='album' AND record_key=?",
    [key],
  );
  const doc = r
    ? albumSchema.parse(decode(r.payload))
    : emptyAlbum(year, month);
  requireVault(albumKey(doc) === key, 409);
  // Legacy books store neither dimensions nor dates. Only return known upload dates.
  const [story] = await rows(
    c,
    "SELECT payload FROM vault_records WHERE section_name='moments' AND record_key=?",
    ["story-" + year + "-" + month],
  );
  const d = story && documentSchema.parse(decode(story.payload));
  const originals = d?.kind === "story" ? d.photos.map((p) => p.id) : [];
  const dates: Record<string, string> = {};
  if (originals.length) {
    const files = await rows(
      c,
      "SELECT file_id,DATE_FORMAT(created_at,'%Y-%m-%dT%H:%i:%sZ') AS uploaded FROM vault_files WHERE file_id IN (" +
        placeholders(originals) +
        ")",
      originals,
    );
    for (const file of files)
      dates[file.file_id] = localDay(new Date(file.uploaded));
  }
  return { revision: r?.revision ?? 0, doc, dates };
}
const allowed = ["jpeg", "png", "webp", "gif"];
async function validate(c: Connection, photos: AlbumPhoto[]) {
  if (!photos.length) return;
  const keys = photos.flatMap(ids);
  const files = await rows(
    c,
    "SELECT file_id,media,digest FROM vault_files WHERE file_id IN (" +
      placeholders(keys) +
      ") FOR UPDATE",
    keys,
  );
  const byId = new Map(files.map((f) => [f.file_id, f]));
  const staged: string[] = [];
  for (const p of photos) {
    for (const [i, key] of ids(p).entries()) {
      const f = byId.get(key);
      requireVault(f, 422);
      const type = f.media.replace(/^stage_/, "");
      requireVault(
        i === 0
          ? allowed.includes(type)
          : type === (i === 1 ? "thumb" : "preview"),
        422,
      );
      if (i === 0 && p.digest) requireVault(p.digest === f.digest, 422);
      if (type !== f.media) staged.push(key);
    }
  }
  if (staged.length)
    await c.execute(
      "UPDATE vault_files SET media=SUBSTRING(media,7) WHERE LEFT(media,6)='stage_' AND file_id IN (" +
        placeholders(staged) +
        ")",
      staged,
    );
}
// All writers share the owner_settings lock. Retire only after scanning the
// other live references, including trash and PDF sources, under that lock.
async function retire(c: Connection, targets: AlbumPhoto[], remaining: Album) {
  const candidates = new Set(targets.flatMap(ids));
  for (const p of remaining.photos)
    for (const id of ids(p)) candidates.delete(id);
  let after = "";
  while (candidates.size) {
    const page = await rows(
      c,
      "SELECT record_key,payload FROM vault_records WHERE section_name IN ('moments','album','vision','ideas','future','achievements') AND record_key<>? AND record_key>? ORDER BY record_key LIMIT 12",
      [albumKey(remaining), after],
    );
    for (const r of page) {
      const payload =
        typeof r.payload === "string" ? r.payload : JSON.stringify(r.payload);
      for (const id of payload.match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      ) ?? [])
        candidates.delete(id.toLowerCase());
    }
    if (page.length < 12) break;
    after = page.at(-1)!.record_key;
  }
  const keys = [...candidates];
  if (keys.length)
    await c.execute(
      "UPDATE vault_files SET media='album_pending' WHERE media IN ('jpeg','png','webp','gif','thumb','preview') AND file_id IN (" +
        placeholders(keys) +
        ")",
      keys,
    );
}
export async function saveAlbum(
  c: Connection,
  change: AlbumChange,
): Promise<AlbumRow> {
  const { revision, request, purge } = change;
  const key = albumKey(change.doc);
  const [old] = await rows(
    c,
    "SELECT revision,request_key,payload FROM vault_records WHERE section_name='album' AND record_key=? FOR UPDATE",
    [key],
  );
  const prev: Album = old
    ? albumSchema.parse(decode(old.payload))
    : emptyAlbum(change.doc.year, change.doc.month);
  requireVault(albumKey(prev) === key, 409);
  if (old?.request_key === request)
    return { doc: prev, revision: old.revision };
  requireVault((old?.revision ?? 0) === revision, 409);
  let doc = change.doc;
  if (purge) {
    const removed = new Set(purge);
    const targets = prev.photos.filter((p) => p.trash && removed.has(p.id));
    requireVault(targets.length === removed.size, 409);
    // Derive every candidate from the committed trash, never from client file IDs.
    doc = { ...prev, photos: prev.photos.filter((p) => !removed.has(p.id)) };
    const [story] = await rows(
      c,
      "SELECT payload FROM vault_records WHERE section_name='moments' AND record_key=?",
      ["story-" + doc.year + "-" + doc.month],
    );
    if (story) {
      const d = documentSchema.parse(decode(story.payload));
      if (d.kind === "story")
        doc.omitted = [
          ...new Set([
            ...doc.omitted,
            ...d.photos.filter((p) => removed.has(p.id)).map((p) => p.id),
          ]),
        ];
    }
    albumSchema.parse(doc);
    await retire(c, targets, doc);
  } else {
    const byId = new Map(doc.photos.map((p) => [p.id, p]));
    requireVault(
      prev.photos.every((p) => {
        const next = byId.get(p.id);
        return next && next.thumb === p.thumb && next.preview === p.preview;
      }),
      409,
    );
    requireVault(
      JSON.stringify(prev.omitted) === JSON.stringify(doc.omitted) &&
        !prev.omitted.some((id) => byId.has(id)),
      409,
    );
    const existing = new Set(prev.photos.map((p) => p.id));
    await validate(
      c,
      doc.photos.filter((p) => !existing.has(p.id)),
    );
  }
  const payload = JSON.stringify(doc);
  if (old)
    await c.execute(
      "UPDATE vault_records SET revision=revision+1,request_key=?,payload=? WHERE record_key=?",
      [request, payload, key],
    );
  else
    await c.execute(
      "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES(?,'album',1,?,?)",
      [key, request, payload],
    );
  return { revision: revision + 1, doc };
}
type Run = <T>(work: (c: Connection) => Promise<T>) => Promise<T>;
// A staged file is never readable or referenced before publication. Keep
// interrupted uploads for a day so retries can use the original UUID.
export async function sweepAlbum(
  run: Run,
  root: string | undefined,
  expire: boolean,
) {
  try {
    if (expire)
      await run((c) =>
        c.execute(
          "UPDATE vault_files SET media='album_pending' WHERE LEFT(media,6)='stage_' AND created_at<UTC_TIMESTAMP()-INTERVAL 1 DAY LIMIT 100",
        ),
      );
    const files = await run((c) =>
      rows(
        c,
        "SELECT file_id,relative_path,media,byte_count FROM vault_files WHERE media='album_pending' LIMIT 1600",
      ),
    );
    const done: string[] = [];
    for (const f of files) {
      try {
        await removeAlbumFile(root, f);
        done.push(f.file_id);
      } catch {
        /* retry after the next purge */
      }
    }
    if (done.length)
      await run((c) =>
        c.execute(
          "UPDATE vault_files SET media='album_removed' WHERE media='album_pending' AND file_id IN (" +
            placeholders(done) +
            ")",
          done,
        ),
      );
    return files.length !== done.length;
  } catch {
    return true;
  }
}
