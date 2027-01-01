import { gate, checkMoments } from "./moments.js";
import { grantHeader } from "../../../shared/moments.js";
import { localDay } from "../../../shared/discipline.js";
import { selectEntries, decode as decodeAnnual } from "../annual/store.js";
import { albumChange, period } from "../../../shared/album.js";
import { albumIndex, readAlbum, saveAlbum, sweepAlbum } from "./albums.js";
import {
  authorize,
  attempt,
  configure,
  describe,
  readPepper,
} from "./methods.js";
import { Router, type Request } from "express";
import { ZodError } from "zod";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  capacity,
  documentSchema,
  recordKey,
  moveInput,
  recordLimit,
  saveInput,
  section,
  sections,
  uuid,
  type Doc,
  type Picture,
} from "../../../shared/vault.js";
import type { OwnerAccess } from "../owner/routes.js";
import { cleanRemoved, expireStaged, reconcile } from "./attachments.js";
import { deliver, receive, requireVault, usage, VaultError } from "./files.js";

async function query(c: PoolConnection, sql: string, args: string[] = []) {
  return (await c.execute<RowDataPacket[]>(sql, args))[0];
}
async function used(c: PoolConnection) {
  return Number(
    (
      await query(
        c,
        "SELECT COALESCE(SUM(byte_count),0) AS total FROM vault_files f LEFT JOIN vault_sealed_links l ON f.file_id=l.file_id WHERE f.media<>'album_removed' AND (l.phase IS NULL OR l.phase<>'purged')",
      )
    )[0]!.total,
  );
}
// Files predating section markers are private by default. Authorize only
// actual legacy idea attachments, never a UUID copied into a free-text field.
async function legacyIdea(c: PoolConnection, id: string) {
  const docs = await query(
    c,
    "SELECT payload FROM vault_records WHERE section_name='ideas' AND LOCATE(?,payload)>0",
    [id],
  );
  const attached = docs.some((row) => {
    const d = documentSchema.parse(
      typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
    );
    return (
      d.kind === "idea" &&
      (d.files.some((f) => f.id === id) ||
        d.pictures.some((p) => [p.id, p.preview, p.thumb].includes(id)))
    );
  });
  // A shared legacy original still belongs behind the MOMENTS gate.
  return (
    attached &&
    !(
      await query(
        c,
        "SELECT 1 FROM vault_records WHERE section_name IN ('moments','album') AND LOCATE(?,payload)>0 LIMIT 1",
        [id],
      )
    ).length
  );
}
async function goals(c: PoolConnection, year: number) {
  const data = decodeAnnual(
    await query(
      c,
      selectEntries +
        " WHERE c.year_number=? AND e.entry_type='goal' ORDER BY c.id,e.entity_key",
      [String(year)],
    ),
  );
  return data.entries
    .filter((e) => !data.removed.has(e.id))
    .map((e) => ({ id: e.id, name: e.name }));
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
  if (d.kind === "achievement") d.pictures.forEach(photo);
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
  for (const file of files) {
    if (section(d) === "moments") continue;
    if (file.media.startsWith("space_")) file.media = file.media.slice(6);
    else
      requireVault(
        d.kind === "idea" && (await legacyIdea(c, file.file_id)),
        403,
      );
  }
  requireVault(
    files.length === refs.size &&
      files.every((f) => refs.get(f.file_id)?.includes(f.media)),
    422,
  );
}

const columns =
  "CAST(payload AS CHAR CHARACTER SET utf8mb4) AS payload,revision,CAST(created_at AS CHAR) AS created";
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
async function currentKeys(c: PoolConnection, lock = false) {
  const [row] = await query(
    c,
    "SELECT " +
      columns +
      " FROM vault_records WHERE record_key='keys'" +
      (lock ? " FOR UPDATE" : ""),
  );
  if (!row) return null;
  const { doc, revision } = unpack(row);
  requireVault(doc.kind === "keys", 503);
  return { doc, revision };
}
function decodePage(rows: RowDataPacket[], group: string) {
  const damaged: string[] = [];
  const valid = [];
  for (const row of rows) {
    try {
      const entry = unpack(row);
      requireVault(
        recordKey(entry.doc) === row.record_key && section(entry.doc) === group,
        503,
      );
      valid.push(
        group === "security"
          ? { ...entry, trashed: row.section_name === "security_bin" }
          : entry,
      );
    } catch (error) {
      // Trust only the primary key for a damage notice, never the broken payload.
      if (group !== "security" || !row.record_key.startsWith("secret-"))
        throw error;
      damaged.push(row.record_key.slice(7));
    }
  }
  return {
    rows: valid,
    damaged,
    next: rows.length === 64 ? rows.at(-1)!.record_key : null,
  };
}
export function vaultRoutes(
  access: OwnerAccess,
  token: (req: Request) => string | undefined,
  root?: string,
) {
  const api = Router();
  const pepper = readPepper();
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
  api.get("/moments-lock", async (_, res) => {
    const [state] = await read((c) =>
      query(
        c,
        "SELECT pin_hash IS NOT NULL AS configured FROM moments_lock WHERE id=1",
      ),
    );
    res.json({ configured: !!Number(state?.configured) });
  });
  api.post("/moments-lock", async (req, res) => {
    requireVault(req.is("application/json"), 415);
    const result = await gate(access, token(req)!, req);
    if (result.retry) res.set("Retry-After", String(result.retry));
    if (result.grant) res.json({ grant: result.grant });
    else res.status(result.status).end();
  });
  api.get("/achievement-goals/:year", async (req, res) => {
    requireVault(/^(202[789]|2030)$/.test(req.params.year));
    res.json(await read((c) => goals(c, Number(req.params.year))));
  });
  api.get("/security/keys", async (_, res) => {
    const keys = await access.database.withSession((orm, c) =>
      orm.transaction(() => accessSnapshot(c)),
    );
    res.json(keys);
  });
  async function accessSnapshot(c: PoolConnection) {
    const current = await currentKeys(c);
    if (!current)
      requireVault(
        !(
          await query(
            c,
            "SELECT 1 FROM vault_records WHERE section_name IN ('security','security_bin') LIMIT 1",
          )
        ).length,
        503,
      );
    return describe(c, current, !!pepper);
  }
  api.post("/security/attempt", async (req, res) => {
    requireVault(req.is("application/json"), 415);
    const session = token(req)!;
    res.json(
      await commit(session, async (c) =>
        attempt(c, await currentKeys(c, true), req, session, pepper),
      ),
    );
  });
  api.post("/security/configure", async (req, res) => {
    requireVault(req.is("application/json"), 415);
    const session = token(req)!;
    res.json(
      await commit(session, async (c) =>
        configure(c, await currentKeys(c, true), req, session, pepper),
      ),
    );
  });
  api.get("/security/status", async (req, res) => {
    authorize(req, await read((c) => currentKeys(c)));
    res.status(204).end();
  });
  api.get("/usage", async (_, res) =>
    res.json(await usage(root, await read(used))),
  );
  let nextSweep = 0;
  api.get("/albums", async (req, res) => {
    await read((c) => checkMoments(c, req, token(req)!));
    res.json(await read(albumIndex));
    if (Date.now() >= nextSweep) {
      nextSweep = Date.now() + 3600000;
      void sweepAlbum(read, root, true);
    }
  });
  api.get("/albums/:year/:month", async (req, res) => {
    const { year, month } = period.parse({
      year: Number(req.params.year),
      month: Number(req.params.month),
    });
    res.json(
      await read(async (c) => {
        await checkMoments(c, req, token(req)!);
        return readAlbum(c, year, month);
      }),
    );
  });
  api.post("/albums", async (req, res) => {
    requireVault(req.is("application/json"), 415);
    const change = albumChange.parse(req.body);
    const row = await commit(token(req)!, async (c) => {
      await checkMoments(c, req, token(req)!, true);
      return saveAlbum(c, change);
    });
    if (change.purge) row.cleanupPending = await sweepAlbum(read, root, false);
    res.json(row);
  });
  api.get("/files/:id", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const [file] = await read((c) =>
      query(
        c,
        "SELECT f.* FROM vault_files f LEFT JOIN vault_sealed_links l ON f.file_id=l.file_id WHERE f.file_id=? AND f.media NOT IN ('uploading','album_pending','album_removed') AND LEFT(f.media,6)<>'stage_' AND NOT EXISTS (SELECT 1 FROM vault_attachment_holds h WHERE h.file_id=f.file_id AND h.expires_at IS NOT NULL) AND (l.phase IS NULL OR l.phase IN ('staged','linked'))",
        [id],
      ),
    );
    requireVault(file, 404);
    if (file.media === "sealed")
      authorize(req, await read((c) => currentKeys(c)));
    else if (file.media.startsWith("space_")) file.media = file.media.slice(6);
    else if (req.get(grantHeader))
      await read((c) => checkMoments(c, req, token(req)!));
    else requireVault(await read((c) => legacyIdea(c, id)), 403);
    await deliver(res, root, file);
  });
  let uploading = false;
  api.put("/files/:media/:id", async (req, res) => {
    if (req.params.media === "sealed")
      authorize(req, await read((c) => currentKeys(c)));
    const owner =
      req.params.media === "sealed"
        ? uuid.parse(req.get("X-Oscar-Item"))
        : null;
    const staged = req.get("X-Oscar-Album") === "1";
    const memory = staged || !!req.get(grantHeader);
    if (memory) await read((c) => checkMoments(c, req, token(req)!));
    if (staged) {
      const id = uuid.parse(req.params.id);
      const media = req.params.media;
      requireVault(
        ["jpeg", "png", "gif", "webp", "thumb", "preview"].includes(media),
        422,
      );
      const [existing] = await read((c) =>
        query(
          c,
          "SELECT media,digest,byte_count FROM vault_files WHERE file_id=?",
          [id],
        ),
      );
      if (existing) {
        requireVault(
          existing.media === "stage_" + media &&
            existing.digest === req.get("X-Oscar-Digest") &&
            existing.byte_count === Number(req.get("Content-Length")),
          409,
        );
        req.resume();
        res.json({ id });
        return;
      }
    }
    requireVault(!uploading, 429);
    uploading = true;
    let reserved: string | undefined;
    try {
      const data = await receive(
        req,
        root,
        await read(used),
        async (id, bytes) => {
          requireVault(owner);
          await commit(token(req)!, async (c) => {
            authorize(req, await currentKeys(c, true));
            const [item] = await query(
              c,
              "SELECT section_name FROM vault_records WHERE record_key=? FOR UPDATE",
              ["secret-" + owner],
            );
            requireVault(!item || item.section_name === "security", 409);
            requireVault((await used(c)) + bytes <= capacity, 507);
            await c.execute(
              "INSERT INTO vault_files(file_id,relative_path,media,byte_count,digest) VALUES(?,?,'uploading',?,'')",
              [id, "vault-v1/" + id, bytes],
            );
            await c.execute(
              "INSERT INTO vault_sealed_links(file_id,item_id,phase) VALUES(?,?,'staged')",
              [id, owner],
            );
          });
          reserved = id;
        },
      );
      await commit(token(req)!, async (c) => {
        if (data.media === "sealed") {
          authorize(req, await currentKeys(c, true));
          const [row] = await query(
            c,
            "SELECT phase FROM vault_sealed_links WHERE file_id=? FOR UPDATE",
            [data.id],
          );
          requireVault(row?.phase === "staged", 409);
          await c.execute(
            "UPDATE vault_files SET media='sealed',digest=? WHERE file_id=? AND media='uploading'",
            [data.digest, data.id],
          );
          return;
        }
        if (memory) await checkMoments(c, req, token(req)!, true);
        requireVault((await used(c)) + data.bytes <= capacity, 507);
        await c.execute(
          "INSERT INTO vault_files(file_id,relative_path,media,byte_count,digest) VALUES(?,?,?,?,?)",
          [
            data.id,
            data.path,
            staged
              ? "stage_" + data.media
              : memory
                ? data.media
                : "space_" + data.media,
            data.bytes,
            data.digest,
          ],
        );
      });
      res
        .status(201)
        .json({ id: data.id, bytes: data.bytes, digest: data.digest });
    } catch (error) {
      if (reserved) {
        // A lost acknowledgement might hide a successful commit. Only retire
        // this upload if the database still proves it never became readable.
        try {
          await read((c) =>
            c.execute(
              `UPDATE vault_sealed_links l JOIN vault_files f ON f.file_id=l.file_id
          SET l.phase='removing' WHERE l.file_id=? AND l.phase='staged' AND f.media='uploading'`,
              [reserved!],
            ),
          );
          await cleanRemoved(read, root);
        } catch {
          /* The next authenticated sweep handles a database outage. */
        }
      }
      throw error;
    } finally {
      uploading = false;
    }
  });
  api.get("/:section", async (req, res) => {
    const group = sections.parse(req.params.section);
    if (group === "moments")
      await read((c) => checkMoments(c, req, token(req)!));
    const after = String(req.query.after ?? "");
    requireVault(/^[a-z0-9-]{0,96}$/.test(after));
    const rows = await read(async (c) => {
      const data = await query(
        c,
        "SELECT section_name,record_key," +
          columns +
          " FROM vault_records WHERE section_name IN (?,?) AND record_key>? AND record_key<>'keys' ORDER BY record_key LIMIT 64",
        [group, group === "security" ? "security_bin" : group, after],
      );
      if (group === "security") authorize(req, await currentKeys(c));
      return data;
    });
    res.json(decodePage(rows, group));
  });
  api.post("/security/cleanup", async (req, res) => {
    await commit(token(req)!, async (c) => {
      authorize(req, await currentKeys(c, true));
      await expireStaged(c);
    });
    res.json(await cleanRemoved(read, root));
  });
  api.post("/security/items", async (req, res) => {
    // Fixed stages only. Driver exceptions may contain SQL and private values.
    res.locals.itemStage = "request";
    requireVault(req.is("application/json"), 415);
    const { action, id, revision, request, files } = moveInput.parse(req.body);
    const key = "secret-" + id;
    const target = {
      trash: "security_bin",
      restore: "security",
      purge: "security_purged",
    }[action];
    res.locals.itemStage = "access";
    await commit(token(req)!, async (c) => {
      authorize(req, await currentKeys(c, true));
      res.locals.itemStage = "record";
      const [old] = await query(
        c,
        "SELECT section_name,request_key," +
          columns +
          " FROM vault_records WHERE record_key=? FOR UPDATE",
        [key],
      );
      requireVault(old, 404);
      if (old.request_key === request) {
        requireVault(
          old.section_name === target && old.revision === revision + 1,
          409,
        );
        return;
      }
      requireVault(
        old.revision === revision &&
          old.section_name ===
            (action === "trash" ? "security" : "security_bin"),
        409,
      );
      const { doc } = unpack(old);
      requireVault(doc.kind === "secret" && doc.id === id, 409);
      res.locals.itemStage = "links";
      if (action === "trash")
        await reconcile(c, id, revision, {
          before: files,
          after: files,
          discard: [],
        });
      if (action === "purge") {
        await c.execute(
          "UPDATE vault_sealed_links SET phase='removing' WHERE item_id=? AND phase IN ('linked','staged')",
          [id],
        );
      }
      res.locals.itemStage = "write";
      // Moves only change metadata. Only a purge can replace the ciphertext
      // with a tombstone that prevents a stale create from reusing the UUID.
      await c.execute(
        action === "purge"
          ? "UPDATE vault_records SET section_name=?,revision=revision+1,request_key=?,payload='{}' WHERE record_key=?"
          : "UPDATE vault_records SET section_name=?,revision=revision+1,request_key=? WHERE record_key=?",
        [target, request, key],
      );
      res.locals.itemStage = "commit";
    });
    res.json({
      revision: revision + 1,
      cleanupPending:
        action === "purge" && (await cleanRemoved(read, root)).cleanupPending,
    });
  });
  api.post("/", async (req, res) => {
    requireVault(req.is("application/json"), 415);
    const { doc, revision, request, links, withdraw } = saveInput.parse(
      req.body,
    );
    requireVault(!withdraw || doc.kind !== "secret", 403);
    requireVault(doc.kind !== "keys", 403);
    const key = recordKey(doc),
      payload = JSON.stringify(doc);
    requireVault(Buffer.byteLength(payload) <= recordLimit(doc), 413);
    const saved = await commit(token(req)!, async (c) => {
      if (section(doc) === "moments")
        await checkMoments(c, req, token(req)!, true);
      if (doc.kind === "secret") authorize(req, await currentKeys(c, true));
      const [old] = await query(
        c,
        "SELECT section_name,request_key," +
          columns +
          " FROM vault_records WHERE record_key=? FOR UPDATE",
        [key],
      );
      // A withdrawn first revision is invisible, but its monotonically
      // increasing version still prevents an old tab overwriting a recreation.
      const vacant = old?.section_name === "vacant" && doc.kind !== "secret";
      requireVault(!old || vacant || old.section_name === section(doc), 409);
      if (withdraw) {
        requireVault(old, 409);
        if (
          vacant &&
          old.request_key === request &&
          old.revision === revision + 1
        )
          return { revision: old.revision };
        requireVault(
          !vacant &&
            old.revision === revision &&
            JSON.stringify(unpack(old).doc) === payload,
          409,
        );
        await c.execute(
          "UPDATE vault_records SET section_name='vacant',revision=revision+1,request_key=?,payload='{}' WHERE record_key=?",
          [request, key],
        );
        return { revision: revision + 1 };
      }
      if (old?.request_key === request) {
        requireVault(JSON.stringify(unpack(old).doc) === payload, 409);
        return unpack(old);
      }
      requireVault(
        (old?.revision ?? 0) === revision || (vacant && revision === 0),
        409,
      );
      if (doc.kind === "secret") {
        requireVault(links, 409);
        await reconcile(c, doc.id, revision, links);
      } else {
        if (doc.kind === "achievement") {
          requireVault(
            doc.day <= localDay(access.clock?.() ?? new Date()),
            422,
          );
          if (doc.goal) {
            const prev = old && !vacant ? unpack(old).doc : undefined;
            if (
              prev?.kind !== "achievement" ||
              prev.goal !== doc.goal ||
              prev.day.slice(0, 4) !== doc.day.slice(0, 4)
            )
              requireVault(
                (await goals(c, Number(doc.day.slice(0, 4)))).some(
                  (g) => g.id === doc.goal,
                ),
                422,
              );
          }
        }
        await validateLinks(c, doc);
      }
      if (old)
        await c.execute(
          "UPDATE vault_records SET revision=revision+1, request_key=?,payload=?,section_name=? WHERE record_key=?",
          [request, payload, section(doc), key],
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
    res.json(
      doc.kind === "secret"
        ? {
            ...saved,
            cleanupPending: (await cleanRemoved(read, root)).cleanupPending,
          }
        : saved,
    );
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
    if (res.locals.itemStage)
      res.set("X-Oscar-Item-Stage", res.locals.itemStage);
    res.status(status).json({ error: "VAULT_UNAVAILABLE" });
  }) satisfies import("express").ErrorRequestHandler);
  return api;
}
