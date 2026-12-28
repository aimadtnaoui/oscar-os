import { maxFile, type Of } from "../../../shared/vault";
type Bytes = Uint8Array<ArrayBuffer>;
const encode = (s: string) => new TextEncoder().encode(s);
const random = (length: number) =>
  crypto.getRandomValues(new Uint8Array(length));
const base64 = (b: Bytes) =>
  btoa(Array.from(b, (x) => String.fromCharCode(x)).join(""));
const decode = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
const key = (bytes: Bytes) =>
  crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
async function importAndClear(bytes: Bytes) {
  try {
    if (bytes.length !== 32) throw Error();
    return await key(bytes);
  } finally {
    bytes.fill(0);
  }
}
export function derive(password: string, salt: Bytes) {
  return new Promise<CryptoKey>((resolve, reject) => {
    const worker = new Worker(new URL("./vault-kdf.ts", import.meta.url), {
      type: "module",
    });
    const stop = () => {
      worker.terminate();
      reject(new Error());
    };
    worker.onerror = stop;
    worker.onmessage = ({ data }: MessageEvent<Bytes | null>) => {
      worker.terminate();
      if (!data) return reject(new Error());
      resolve(importAndClear(data));
    };
    worker.postMessage({ password, salt });
  });
}
function params(iv: Bytes, purpose: string) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: encode("oscar-v1/" + purpose),
    tagLength: 128,
  };
}
async function seal(k: CryptoKey, purpose: string, b: Bytes) {
  const iv = random(12);
  const encrypted = await crypto.subtle.encrypt(params(iv, purpose), k, b);
  const box = new Uint8Array(encrypted.byteLength + 12);
  box.set(iv);
  box.set(new Uint8Array(encrypted), 12);
  return box;
}
async function open(k: CryptoKey, purpose: string, box: Bytes) {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      params(box.slice(0, 12), purpose),
      k,
      box.subarray(12),
    ),
  );
}
type Kdf = typeof derive;
async function wrap(master: Bytes, password: string, kdf: Kdf) {
  const salt = random(16);
  return {
    salt: base64(salt),
    passwordBox: base64(
      await seal(await kdf(password, salt), "password", master),
    ),
  };
}
export async function setup(password: string, kdf = derive) {
  const master = random(32),
    recovery = random(32);
  try {
    const keys: Of<"keys"> = {
      kind: "keys",
      version: 1,
      ...(await wrap(master, password, kdf)),
      recoveryBox: base64(await seal(await key(recovery), "recovery", master)),
    };
    return { keys, code: base64(recovery), master: await key(master) };
  } finally {
    master.fill(0);
    recovery.fill(0);
  }
}
export async function unlock(keys: Of<"keys">, password: string, kdf = derive) {
  return importAndClear(
    await open(
      await kdf(password, decode(keys.salt)),
      "password",
      decode(keys.passwordBox),
    ),
  );
}
export async function recover(
  keys: Of<"keys">,
  code: string,
  password: string,
  kdf = derive,
) {
  const master = await open(
    await importAndClear(decode(code.trim())),
    "recovery",
    decode(keys.recoveryBox),
  );
  try {
    return {
      keys: { ...keys, ...(await wrap(master, password, kdf)) },
      master: await key(master),
    };
  } finally {
    master.fill(0);
  }
}
export async function encryptItem(
  master: CryptoKey,
  id: string,
  data: unknown,
): Promise<Of<"secret">> {
  const bytes = encode(JSON.stringify(data));
  try {
    return {
      kind: "secret",
      id,
      box: base64(await seal(master, "item/" + id, bytes)),
    };
  } finally {
    bytes.fill(0);
  }
}
export async function decryptItem(
  master: CryptoKey,
  item: Of<"secret">,
): Promise<unknown> {
  const bytes = await open(master, "item/" + item.id, decode(item.box));
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally {
    bytes.fill(0);
  }
}

// Each block is authenticated in context, including length, position and owning item.
// Blob slices avoid allocating a contiguous plaintext buffer the size of the file.
const block = 1024 * 1024;
const sealedSize = (size: number) => 4 + size + Math.ceil(size / block) * 28;
export const fits = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && sealedSize(n) <= maxFile;
const purpose = (owner: string, id: string, size: number, i: number) =>
  ["file", owner, id, size, i].join("/");
export async function protect(
  master: CryptoKey,
  owner: string,
  id: string,
  file: Blob,
  signal: AbortSignal,
) {
  if (!fits(file.size)) throw Error();
  const parts: BlobPart[] = ["OSV1"];
  for (let i = 0; i < file.size; i += block) {
    signal.throwIfAborted();
    const plain = new Uint8Array(await file.slice(i, i + block).arrayBuffer());
    try {
      parts.push(await seal(master, purpose(owner, id, file.size, i), plain));
    } finally {
      plain.fill(0);
    }
  }
  return new Blob(parts);
}
export async function reveal(
  master: CryptoKey,
  owner: string,
  id: string,
  file: Blob,
  size: number,
  signal: AbortSignal,
) {
  if (
    !fits(size) ||
    file.size !== sealedSize(size) ||
    (await file.slice(0, 4).text()) !== "OSV1"
  )
    throw Error();
  const parts: Blob[] = [];
  for (let i = 0, start = 4; i < size; i += block, start += block + 28) {
    signal.throwIfAborted();
    const box = new Uint8Array(
      await file.slice(start, start + block + 28).arrayBuffer(),
    );
    const plain = await open(master, purpose(owner, id, size, i), box);
    parts.push(new Blob([plain]));
    plain.fill(0);
  }
  return new Blob(parts, { type: "application/octet-stream" });
}
