import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { SecretLinks } from "../../../shared/vault.js";
import { requireVault, removeSealed } from "./files.js";

// File names and field data stay in the authenticated client ciphertext.
// Only opaque IDs are needed to bind uploads and prevent cross-item removal.
export async function reconcile(
  c: PoolConnection,
  id: string,
  revision: number,
  { before, after, discard }: SecretLinks,
) {
  const previous = new Set(before),
    keep = new Set(after);
  requireVault(revision > 0 || !before.length);
  requireVault(discard.every((f) => !previous.has(f) && !keep.has(f)));
  const [linked] = await c.execute<RowDataPacket[]>(
    "SELECT l.file_id FROM vault_sealed_links l LEFT JOIN vault_attachment_holds h ON h.file_id=l.file_id WHERE l.item_id=? AND l.phase='linked' AND h.expires_at IS NULL FOR UPDATE",
    [id],
  );
  requireVault(
    linked.every((row) => previous.has(row.file_id)),
    409,
  );
  const ids = [...new Set([...before, ...after, ...discard])];
  if (!ids.length) return;
  const [rows] = await c.execute<RowDataPacket[]>(
    `SELECT f.file_id,l.item_id,l.phase,h.expires_at,h.expires_at>UTC_TIMESTAMP(6) restorable
 FROM vault_files f LEFT JOIN vault_sealed_links l ON l.file_id=f.file_id LEFT JOIN vault_attachment_holds h ON h.file_id=f.file_id
 WHERE f.media='sealed' AND f.file_id IN (${ids.map(() => "?").join(",")}) FOR UPDATE`,
    ids,
  );
  requireVault(rows.length === ids.length, 422);
  for (const row of rows) {
    const file = row.file_id;
    if (!row.phase) {
      // Older envelopes predate server-side associations. Only the unlocked
      // client has their original UUIDs. Bind once on the first edit or trash.
      requireVault(previous.has(file) && !linked.length, 409);
      await c.execute(
        "INSERT INTO vault_sealed_links(file_id,item_id,phase) VALUES(?,?,?)",
        [file, id, "linked"],
      );
    } else if (row.expires_at) {
      // Only the same item may reclaim a detached opaque file, under the
      // same locks that decide expiry. Never revive a removal in progress.
      requireVault(
        row.item_id === id &&
          row.phase === "linked" &&
          Number(row.restorable) === 1 &&
          keep.has(file) &&
          !previous.has(file),
        409,
      );
      await c.execute(
        "UPDATE vault_attachment_holds SET expires_at=NULL WHERE file_id=?",
        [file],
      );
      continue;
    } else
      requireVault(
        row.item_id === id &&
          row.phase === (previous.has(file) ? "linked" : "staged"),
        409,
      );
    if (previous.has(file)) {
      if (!keep.has(file))
        await c.execute(
          "INSERT INTO vault_attachment_holds(file_id,expires_at) VALUES(?,UTC_TIMESTAMP(6)+INTERVAL 24 HOUR) ON DUPLICATE KEY UPDATE expires_at=UTC_TIMESTAMP(6)+INTERVAL 24 HOUR",
          [file],
        );
      continue;
    }
    await c.execute("UPDATE vault_sealed_links SET phase=? WHERE file_id=?", [
      keep.has(file) ? "linked" : "removing",
      file,
    ]);
  }
}

// Never infer abandonment from an absent link: all pre-0015 files lack one.
// A failed item save can be retried with the same upload during the grace period.
export async function expireStaged(c: PoolConnection) {
  await c.execute(`UPDATE vault_sealed_links l JOIN vault_attachment_holds h ON h.file_id=l.file_id
 SET l.phase='removing' WHERE l.phase='linked' AND h.expires_at<=UTC_TIMESTAMP(6)`);
  await c.execute(`UPDATE vault_sealed_links l JOIN vault_files f ON f.file_id=l.file_id
 SET l.phase='removing'
 WHERE l.phase='staged' AND f.media IN ('sealed','uploading')
 AND f.created_at < UTC_TIMESTAMP(6) - INTERVAL 24 HOUR`);
}

type Read = <T>(work: (c: PoolConnection) => Promise<T>) => Promise<T>;
// Pending files are already inaccessible. Never unlink on an unconfirmed
// transaction. Retry interrupted cleanup on subsequent SECURITY writes.
export async function cleanRemoved(
  read: Read,
  root?: string,
  oneBatch = false,
) {
  let freed = false;
  try {
    let pending = false,
      cursor = "";
    // Keyset pagination prevents a bad path from blocking later batches.
    for (;;) {
      const rows = await read(
        async (c) =>
          (
            await c.execute<RowDataPacket[]>(
              "SELECT f.* FROM vault_sealed_links l JOIN vault_files f ON l.file_id=f.file_id WHERE l.phase='removing' AND l.file_id>? ORDER BY l.file_id LIMIT 128",
              [cursor],
            )
          )[0],
      );
      const removed: string[] = [];
      for (const row of rows) {
        try {
          await removeSealed(root, row);
          removed.push(row.file_id);
        } catch {
          /* Keep the pending marker. */
        }
      }
      if (removed.length)
        await read((c) =>
          c.execute(
            `UPDATE vault_sealed_links SET phase='purged' WHERE phase='removing' AND file_id IN (${removed.map(() => "?").join(",")})`,
            removed,
          ),
        );
      if (removed.length !== rows.length) pending = true;
      if (removed.length) freed = true;
      if (oneBatch || rows.length < 128)
        return { cleanupPending: pending, freed };
      cursor = rows.at(-1)!.file_id;
    }
  } catch {
    return { cleanupPending: true, freed };
  }
}
