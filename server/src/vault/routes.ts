import { Router, type Request } from "express";
import { ZodError } from "zod";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  capacity,
  documentSchema,
  recordKey,
  saveInput,
  section,
  sections,
  uuid,
  type Doc,
  type Picture,
} from "../../../shared/vault.js";
import type { OwnerAccess } from "../owner/routes.js";
import { deliver, receive, requireVault, usage, VaultError } from "./files.js";

async function query(c: PoolConnection, sql: string, args: string[] = []) {
  return (await c.execute<RowDataPacket[]>(sql, args))[0];
}
async function used(c: PoolConnection) {
  return Number(
    (
      await query(
        c,
        "SELECT COALESCE(SUM(byte_count),0) AS total FROM vault_files",
      )
    )[0]!.total,
  );
}
async function validateLinks(c: PoolConnection, d: Doc) {
  const refs = new Map<string, string[]>();
  function photo(p?: Picture) {
    if (!p) return;
    refs.set(p.id, ["jpeg", "png", "gif", "webp"]);
    refs.set(p.preview, ["preview"]);
    refs.set(p.thumb, ["thumb"]);
  }
  if (d.kind === "volume") {
    photo(d.cover);
    for (const pdf of d.pdfs) refs.set(pdf.id, ["pdf"]);
    requireVault(d.library !== "moments" || d.year >= 2024);
  }
  if (d.kind === "idea") {
    d.pictures.forEach(photo);
    for (const item of d.files) refs.set(item.id, ["pdf", "attachment"]);
  }
  if (d.kind === "wish") photo(d.picture);
  if (d.kind === "page" || d.kind === "story") {
    d.photos.forEach(photo);
    for (const layer of d.layers)
      if (layer.type === "photo")
        requireVault(d.photos.some((p) => p.id === layer.id));
  }
  if (!refs.size) return;
  const files = await query(
    c,
    "SELECT file_id,media FROM vault_files WHERE file_id IN (" +
      Array(refs.size).fill("?").join(",") +
      ")",
    [...refs.keys()],
  );
  requireVault(
    files.length === refs.size &&
      files.every((f) => refs.get(f.file_id)?.includes(f.media)),
    422,
  );
}

const columns = "payload,revision,CAST(created_at AS CHAR) AS created";
// MariaDB JSON_VALID columns may be decoded by mysql2 before we see them.
function unpack(row: RowDataPacket) {
  return {
    doc: documentSchema.parse(
      typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
    ),
    revision: row.revision,
    created: row.created,
  };
}
export function vaultRoutes(
  access: OwnerAccess,
  token: (req: Request) => string | undefined,
  root?: string,
) {
  const api = Router();
  // The shared pool rejects overflow. A burst of thumbnails uses one slot
  // for metadata at a time, giving writes and the rest of OSCAR headroom.
  let tail = Promise.resolve();
  function read<T>(work: (c: PoolConnection) => Promise<T>) {
    const result = tail.then(() =>
      access.database.withSession((_, c) => work(c)),
    );
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  // Serialize only short commits, never hold a session or connection while streaming.
  function commit<T>(key: string, work: (c: PoolConnection) => Promise<T>) {
    return access.database.withSession((orm, c) =>
      orm.transaction(async () => {
        requireVault(
          (
            await query(
              c,
              "SELECT 1 FROM owner_sessions WHERE token_hash=? AND expires_ms>? FOR UPDATE",
              [key, String(Date.now())],
            )
          ).length,
          401,
        );
        await query(c, "SELECT id FROM owner_settings WHERE id=1 FOR UPDATE");
        return work(c);
      }),
    );
  }
  api.use(async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (req.method !== "GET" && req.method !== "HEAD")
      requireVault(
        req.get("origin") === access.origin && req.get("x-oscar") === "1",
        403,
      );
    const key = token(req);
    requireVault(
      key &&
        (await read(
          async (c) =>
            (
              await query(
                c,
                "SELECT 1 FROM owner_sessions WHERE token_hash=? AND expires_ms>?",
                [key, String(Date.now())],
              )
            ).length,
        )),
      401,
    );
    next();
  });
  api.get("/usage", async (_, res) =>
    res.json(await usage(root, await read(used))),
  );
  api.get("/files/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const [file] = await read((c) =>
      query(c, "SELECT * FROM vault_files WHERE file_id=?", [id]),
    );
    requireVault(file, 404);
    await deliver(res, root, file);
  });
  let uploading = false;
  api.put("/files/:media/:id", async (req, res) => {
    requireVault(!uploading, 429);
    uploading = true;
    try {
      const data = await receive(req, root, await read(used));
      await commit(token(req)!, async (c) => {
        requireVault((await used(c)) + data.bytes <= capacity, 507);
        await c.execute(
          "INSERT INTO vault_files(file_id,relative_path,media,byte_count,digest) VALUES(?,?,?,?,?)",
          [data.id, data.path, data.media, data.bytes, data.digest],
        );
      });
      res
        .status(201)
        .json({ id: data.id, bytes: data.bytes, digest: data.digest });
    } finally {
      uploading = false;
    }
  });
  api.get("/:section", async (req, res) => {
    const group = sections.parse(req.params.section);
    const after = String(req.query.after ?? "");
    requireVault(/^[a-z0-9-]{0,96}$/.test(after));
    const rows = await read((c) =>
      query(
        c,
        "SELECT record_key," +
          columns +
          " FROM vault_records WHERE section_name=? AND record_key>? ORDER BY record_key LIMIT 64",
        [group, after],
      ),
    );
    res.json({
      rows: rows.map(unpack),
      next: rows.length === 64 ? rows.at(-1)!.record_key : null,
    });
  });
  api.post("/", async (req, res) => {
    requireVault(req.is("application/json"), 415);
    const { doc, revision, request } = saveInput.parse(req.body);
    const key = recordKey(doc),
      payload = JSON.stringify(doc);
    requireVault(Buffer.byteLength(payload) <= 65000, 413);
    const saved = await commit(token(req)!, async (c) => {
      const [old] = await query(
        c,
        "SELECT request_key," +
          columns +
          " FROM vault_records WHERE record_key=? FOR UPDATE",
        [key],
      );
      if (old?.request_key === request) {
        requireVault(JSON.stringify(unpack(old).doc) === payload, 409);
        return unpack(old);
      }
      requireVault((old?.revision ?? 0) === revision, 409);
      if (doc.kind === "keys" && old) {
        const prev = unpack(old).doc;
        requireVault(
          prev.kind === "keys" && prev.recoveryBox === doc.recoveryBox,
          409,
        );
      }
      if (doc.kind === "secret")
        requireVault(
          (
            await query(
              c,
              "SELECT 1 FROM vault_records WHERE record_key='keys'",
            )
          ).length,
          409,
        );
      await validateLinks(c, doc);
      if (old)
        await c.execute(
          "UPDATE vault_records SET revision=revision+1, request_key=?,payload=? WHERE record_key=?",
          [request, payload, key],
        );
      else
        await c.execute(
          "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES(?,?,1,?,?)",
          [key, section(doc), request, payload],
        );
      return unpack(
        (
          await query(
            c,
            "SELECT " + columns + " FROM vault_records WHERE record_key=?",
            [key],
          )
        )[0]!,
      );
    });
    res.json(saved);
  });
  api.use(((error, _req, res, _next) => {
    void _next;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status =
      error instanceof VaultError
        ? error.status
        : error instanceof ZodError
          ? 400
          : error?.code === "EEXIST" || error?.code === "ER_DUP_ENTRY"
            ? 409
            : 503;
    res.status(status).json({ error: "VAULT_UNAVAILABLE" });
  }) satisfies import("express").ErrorRequestHandler);
  return api;
}
