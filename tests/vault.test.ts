import { expect, it } from "vitest";
import { argon2id } from "hash-wasm";
import {
  decryptItem,
  encryptItem,
  setup,
  unlock,
  recover,
  protect,
  reveal,
  fits,
} from "../client/src/vault/crypto";
import { documentSchema } from "../shared/vault";
import { layout } from "../client/src/vault/art";

async function kdf(password: string, salt: Uint8Array) {
  const b = await argon2id({
    password,
    salt,
    iterations: 3,
    memorySize: 65536,
    parallelism: 1,
    hashLength: 32,
    outputType: "binary",
  });
  return crypto.subtle.importKey("raw", new Uint8Array(b), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
it("wraps one non-exportable key; recovery preserves old content and binds ciphertext to the item", async () => {
  const pass = crypto.randomUUID(),
    next = crypto.randomUUID();
  const { master, keys, code } = await setup(pass, kdf);
  expect(master.extractable).toBe(false);
  documentSchema.parse(keys);
  const id = crypto.randomUUID(),
    value = { title: "خاص", file: "secrets.pdf" };
  const item = await encryptItem(master, id, value);
  expect(JSON.stringify({ keys, item })).not.toContain(value.file);
  expect(JSON.stringify(keys)).not.toContain(code);
  expect(item.box).not.toBe((await encryptItem(master, id, value)).box);
  await expect(unlock(keys, next, kdf)).rejects.toThrow();
  await expect(
    recover(keys, btoa("z".repeat(32)), pass, kdf),
  ).rejects.toThrow();
  const restored = await recover(keys, code, next, kdf);
  expect(restored.keys.salt).not.toBe(keys.salt);
  expect(restored.keys.recoveryBox).toBe(keys.recoveryBox);
  const { master: reopened, grant } = await unlock(restored.keys, next, kdf);
  expect(grant).toBe(restored.grant);
  expect(restored.keys.accessHash).not.toBe(keys.accessHash);
  expect(JSON.stringify(restored.keys)).not.toContain(grant);
  expect(JSON.stringify(restored.keys)).not.toContain(restored.resetGrant);
  await expect(unlock(restored.keys, pass, kdf)).rejects.toThrow();
  expect(await decryptItem(reopened, item)).toEqual(value);
  await expect(
    decryptItem(master, { ...item, id: crypto.randomUUID() }),
  ).rejects.toThrow();
  await expect(
    decryptItem(master, { ...item, box: "!!!!" + item.box.slice(4) }),
  ).rejects.toThrow();
});
it("rejects corrupted, substituted and truncated sealed attachments", async () => {
  const k = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const { signal } = new AbortController();
  const file = new Blob(["abc".repeat(400000)]);
  const b = await protect(k, "owner", "id", file, signal);
  expect((await reveal(k, "owner", "id", b, file.size, signal)).size).toBe(
    file.size,
  );
  expect(fits(50000000)).toBe(false);
  await expect(
    reveal(k, "other", "id", b, file.size, signal),
  ).rejects.toThrow();
  await expect(
    reveal(k, "owner", "id", b.slice(0, -1), file.size, signal),
  ).rejects.toThrow();
  const bytes = new Uint8Array(await b.arrayBuffer());
  bytes[500] = bytes[500]! ^ 1;
  await expect(
    reveal(k, "owner", "id", new Blob([bytes]), file.size, signal),
  ).rejects.toThrow();
});
it("validates all template bounds, disallows executable URLs and plaintext secrets", () => {
  for (const mode of ["strip", "lead", "balanced"])
    for (let n = 1; n <= 120; n++) {
      const layers = layout(
        Array.from({ length: n }, (_, i) => String(i)),
        mode,
      );
      expect(
        layers.every(
          (l) =>
            l.x >= 0 &&
            l.y >= 0 &&
            l.w >= 0.04 &&
            l.h >= 0.04 &&
            l.x + l.w <= 1 &&
            l.y + l.h <= 1,
        ),
      ).toBe(true);
    }
  expect(
    documentSchema.safeParse({
      kind: "wish",
      id: crypto.randomUUID(),
      title: "",
      description: "",
      notes: "",
      category: "",
      done: false,
      links: ["javascript:example"],
    }).success,
  ).toBe(false);
  expect(
    documentSchema.safeParse({
      kind: "secret",
      id: crypto.randomUUID(),
      box: "a".repeat(64),
      title: "secret",
    }).success,
  ).toBe(false);
});
