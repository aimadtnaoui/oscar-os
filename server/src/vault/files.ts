import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, statfs, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import {
  capacity,
  maxFile,
  mediaSchema,
  uuid,
  type Media,
} from "../../../shared/vault.js";
import type { RowDataPacket } from "mysql2/promise";

export class VaultError extends Error {
  constructor(readonly status: number) {
    super("Vault request refused");
  }
}
export function requireVault(test: unknown, status = 400): asserts test {
  if (!test) throw new VaultError(status);
}

async function privateDir(path: string) {
  const s = await lstat(path);
  requireVault(
    s.isDirectory() &&
      s.uid === process.getuid?.() &&
      (s.mode & 0o777) === 0o700 &&
      (await realpath(path)) === path,
    503,
  );
}
async function directory(root: string | undefined, create: boolean) {
  requireVault(
    root &&
      isAbsolute(root) &&
      root === resolve(root) &&
      root !== "/" &&
      !(root + sep).startsWith(process.cwd() + sep) &&
      !/(^|\/)(public_html|hbuilds)(\/|$)/.test(root),
    503,
  );
  await privateDir(root);
  const folder = join(root, "vault-v1");
  if (create) {
    try {
      await mkdir(folder, { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  await privateDir(folder);
  return folder;
}
const types: Record<Media, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  thumb: "image/jpeg",
  preview: "image/jpeg",
  pdf: "application/pdf",
  attachment: "application/octet-stream",
  sealed: "application/octet-stream",
};
function matches(media: Media, head: Buffer) {
  const prefix = head.toString("latin1");
  switch (media) {
    case "png":
      return prefix.startsWith("\x89PNG\r\n\x1a\n");
    case "webp":
      return prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP";
    case "gif":
      return /^GIF8[79]a/.test(prefix);
    case "pdf":
      return prefix.startsWith("%PDF-");
    case "attachment":
      return true;
    case "sealed":
      return prefix.startsWith("OSV1");
    default:
      return prefix.startsWith("\xff\xd8\xff");
  }
}

export async function usage(root: string | undefined, used: number) {
  let free = 0;
  try {
    if (root && isAbsolute(root)) {
      await privateDir(root);
      const s = await statfs(root);
      free = s.bavail * s.bsize;
    }
  } catch {
    /* Reads of existing text remain available without the volume. */
  }
  return {
    used,
    capacity,
    available: Math.max(0, Math.min(capacity - used, free)),
  };
}

// A file is visible only after fsync and the journal commit. Never overwrite
// an old UUID or unlink a completed file on an ambiguous database failure.
export async function receive(
  req: Request,
  root: string | undefined,
  used: number,
  reserveSealed: (id: string, bytes: number) => Promise<void>,
) {
  const id = uuid.parse(req.params.id);
  const media = mediaSchema.parse(req.params.media);
  const bytes = Number(req.get("content-length"));
  requireVault(
    req.get("content-type") === "application/octet-stream" &&
      !req.get("content-encoding") &&
      !req.get("transfer-encoding"),
    415,
  );
  requireVault(
    Number.isSafeInteger(bytes) && bytes > 0 && bytes <= maxFile,
    413,
  );
  const dir = await directory(root, true);
  requireVault((await usage(root, used)).available >= bytes, 507);
  const path = join(dir, id);
  const handle = await open(path, "wx", 0o600);
  const hash = createHash("sha256");
  let size = 0,
    head = Buffer.alloc(0);
  try {
    try {
      // Reserve the exclusive new UUID before writing any secret bytes.
      // A crash during streaming leaves a tracked, unreadable upload.
      if (media === "sealed") await reserveSealed(id, bytes);
      for await (const chunk of req) {
        size += chunk.length;
        requireVault(size <= bytes, 413);
        if (head.length < 12)
          head = Buffer.concat([head, chunk.subarray(0, 12 - head.length)]);
        hash.update(chunk);
        await handle.writeFile(chunk);
      }
      requireVault(req.complete && size === bytes && matches(media, head), 422);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const folder = await open(dir, "r");
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
  } catch (error) {
    await unlink(path);
    throw error;
  }
  return {
    id,
    media,
    bytes,
    path: "vault-v1/" + id,
    digest: hash.digest("hex"),
  };
}

export async function deliver(
  res: Response,
  root: string | undefined,
  row: RowDataPacket,
) {
  const id = uuid.parse(row.file_id);
  const media = mediaSchema.parse(row.media);
  requireVault(row.relative_path === "vault-v1/" + id, 404);
  const dir = await directory(root, false);
  const file = await open(
    join(dir, id),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const s = await file.stat();
    requireVault(
      s.isFile() &&
        s.nlink === 1 &&
        s.uid === process.getuid?.() &&
        (s.mode & 0o777) === 0o600 &&
        s.size === Number(row.byte_count),
      404,
    );
    res.set({
      "Content-Type": types[media],
      "Content-Length": String(s.size),
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": types[media].startsWith("image/")
        ? "inline"
        : "attachment",
      "X-Content-Type-Options": "nosniff",
    });
    await pipeline(file.createReadStream({ autoClose: false }), res);
  } finally {
    await file.close();
  }
}

// Only run after the database has committed the loss of the reference.
// A retry after unlink but before journal acknowledgement is harmless.
export async function removeSealed(
  root: string | undefined,
  row: RowDataPacket,
) {
  const id = uuid.parse(row.file_id);
  requireVault(
    (row.media === "sealed" || row.media === "uploading") &&
      row.relative_path === "vault-v1/" + id,
    503,
  );
  return removePrivate(root, row, id);
}
export function removeAlbumFile(root: string | undefined, row: RowDataPacket) {
  const id = uuid.parse(row.file_id);
  requireVault(
    row.media === "album_pending" && row.relative_path === "vault-v1/" + id,
    503,
  );
  return removePrivate(root, row, id);
}
async function removePrivate(
  root: string | undefined,
  row: RowDataPacket,
  id: string,
) {
  const dir = await directory(root, false);
  const path = join(dir, id);
  try {
    const s = await lstat(path);
    requireVault(
      s.isFile() &&
        s.nlink === 1 &&
        s.uid === process.getuid?.() &&
        (s.mode & 0o777) === 0o600 &&
        (row.media === "uploading"
          ? s.size <= Number(row.byte_count)
          : s.size === Number(row.byte_count)),
      503,
    );
    await unlink(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const folder = await open(dir, "r");
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}
