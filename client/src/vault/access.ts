import { documentSchema } from "../../../shared/vault";
import type {
  AttemptResult,
  Config,
  Enrollment,
  KeyInfo,
  Method,
} from "../../../shared/vault-access";
import { api, Problem } from "./shelf";
import {
  argonBytes,
  base64,
  decode,
  derive,
  envelope,
  importAndClear,
  key,
  open,
  random,
  seal,
  type Bytes,
} from "./crypto";

export type Access = { master: CryptoKey; authorization: string };
export type Choice = Method | "key";
export type Change =
  Choice | "enable" | "create" | "reset-key" | "reset-word" | "reset-question";
export const unavailable =
  "تعذّر استخدام وسائل الحماية. تحقق من إعداد سر الخادم.";
export const locked = "تم تعطيل سؤال الأمان. أعد تفعيله من إعدادات الخزنة.";
export const normalizeWord = (text: string) =>
  text.normalize("NFC").trim().toLowerCase();
export const validPassword = (s: string) =>
  /^[0-9٠-٩۰-۹]{10}$/u.test(s) || Array.from(s).length >= 12;
export const generateCode = () => base64(random(32));
export async function keyInfo(signal: AbortSignal): Promise<KeyInfo> {
  const info: KeyInfo = await (await api("/security/keys", { signal })).json();
  if (info.keys) {
    const { doc, revision } = info.keys;
    if (
      documentSchema.parse(doc).kind !== "keys" ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    )
      throw Error();
  }
  return info;
}
async function send<T>(
  path: string,
  body: unknown,
  signal: AbortSignal,
  authorization?: string,
): Promise<T> {
  signal.throwIfAborted();
  const res = await api("/security/" + path, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "X-Oscar": "1",
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify(body),
  });
  return res.json();
}
// Independent domains: the server receives only the proof and the sealed
// envelope. Neither the Argon2 output nor the wrapping key leaves the browser.
async function factors(method: Method, value: string, salt: Bytes) {
  const bytes = await argonBytes(
    method === "word" ? normalizeWord(value) : value,
    salt,
  );
  try {
    const seed = await crypto.subtle.importKey("raw", bytes, "HKDF", false, [
      "deriveBits",
      "deriveKey",
    ]);
    const params = (purpose: string) => ({
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: new TextEncoder().encode("oscar-v3/" + method + "/" + purpose),
    });
    const wrapping = await crypto.subtle.deriveKey(
      params("wrap"),
      seed,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const proof = base64(
      new Uint8Array(
        await crypto.subtle.deriveBits(params("proof"), seed, 256),
      ),
    );
    return { wrapping, proof };
  } finally {
    bytes.fill(0);
  }
}
async function enroll(
  method: Method,
  values: string[],
  master: Bytes,
  signal: AbortSignal,
) {
  const salt = random(16);
  const variants: Enrollment["variants"] = [];
  let access = "";
  for (const value of values) {
    signal.throwIfAborted();
    const { proof, wrapping } = await factors(method, value, salt);
    const { box, hash, grant } = await envelope(wrapping, method, master);
    variants.push({ box, hash, proof });
    if (method === "password") access = grant;
  }
  return { data: { variants, salt: base64(salt) }, access };
}

async function readBox(
  info: KeyInfo,
  method: Choice,
  value: string,
  signal: AbortSignal,
) {
  const { doc, revision } = info.keys!;
  if (method === "key")
    return open(
      await importAndClear(decode(value.trim())),
      "keys-v2/recovery",
      decode(doc.recoveryBox),
    );
  if (method === "password" && doc.version === 2)
    return open(
      await derive(value, decode(doc.salt)),
      "keys-v2/password",
      decode(doc.passwordBox),
    );
  const salt = info.salts[method];
  if (!salt || !info.ready) throw new Problem(unavailable);
  const { proof, wrapping } = await factors(method, value, decode(salt));
  const result = await send<AttemptResult>(
    "attempt",
    { revision, method, proof },
    signal,
  );
  if ("error" in result)
    throw new Problem(
      result.error === "disabled"
        ? locked
        : result.error === "wait"
          ? "محاولات كثيرة. انتظر قليلًا قبل المحاولة مجددًا."
          : "تعذّر التحقق. راجع ما أدخلته.",
    );
  return open(wrapping, "keys-v2/" + method, decode(result.box));
}
const auth = (revision: number, grant: string) =>
  "Vault " + revision + "." + grant;
export async function unlockVault(
  info: KeyInfo,
  password: string,
  signal: AbortSignal,
): Promise<Access> {
  const bytes = await readBox(info, "password", password, signal);
  try {
    if (bytes.length !== 64) throw Error();
    return {
      master: await key(bytes.subarray(0, 32)),
      authorization: auth(info.keys!.revision, base64(bytes.subarray(32))),
    };
  } finally {
    bytes.fill(0);
  }
}
// During the second recovery step keep only an ephemeral, non-extractable
// wrapping key and ciphertext in memory. Never cache the raw master or input.
export async function startReset(
  info: KeyInfo,
  method: Exclude<Choice, "password">,
  value: string,
  signal: AbortSignal,
) {
  const bytes = await readBox(info, method, value, signal);
  try {
    if (bytes.length !== 64) throw Error();
    const ephemeral = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    return {
      ephemeral,
      box: await seal(ephemeral, "reset", bytes),
      method,
      info,
      until: Date.now() + 300000,
    };
  } finally {
    bytes.fill(0);
  }
}
export type Reset = Awaited<ReturnType<typeof startReset>>;
type Update = {
  action: Change;
  password: string;
  values?: string[];
  code?: string;
};
async function prepare(
  info: KeyInfo,
  bytes: Bytes,
  { action, password, values, code }: Update,
  signal: AbortSignal,
) {
  try {
    if (!info.ready) throw new Problem(unavailable);
    if (bytes.length !== 64) throw Error();
    const revision = info.keys?.revision ?? 0;
    const authorization = revision
      ? auth(revision, base64(bytes.subarray(32)))
      : undefined;
    const master = bytes.subarray(0, 32);
    const { data, access } = await enroll(
      "password",
      [password],
      master,
      signal,
    );
    const common = { revision, password: data };
    let body: Config;
    if (action === "word" || action === "question") {
      const result = await enroll(action, values!, master, signal);
      body = { ...common, action, method: result.data };
    } else if (action === "key" || action === "create") {
      const { hash, box } = await envelope(
        await importAndClear(decode(code!)),
        "recovery",
        master,
      );
      body = { ...common, action, recovery: { hash, box } };
    } else body = { ...common, action };
    return { body, authorization, access, master: await key(master) };
  } finally {
    bytes.fill(0);
  }
}
export async function createVault(
  info: KeyInfo,
  password: string,
  signal: AbortSignal,
) {
  const code = generateCode();
  return {
    code,
    prepared: await prepare(
      info,
      random(64),
      { action: "create", code, password },
      signal,
    ),
  };
}
export async function commit(
  prepared: Awaited<ReturnType<typeof prepare>>,
  signal: AbortSignal,
): Promise<Access> {
  const { body, authorization, access, master } = prepared;
  const { revision } = await send<{ revision: number }>(
    "configure",
    body,
    signal,
    authorization,
  );
  return { master, authorization: auth(revision, access) };
}
export async function finishReset(
  reset: Reset,
  password: string,
  signal: AbortSignal,
) {
  if (Date.now() > reset.until)
    throw new Problem("انتهت مهلة الاسترجاع. ارجع وأعد التحقق.");
  const bytes = await open(reset.ephemeral, "reset", reset.box);
  return commit(
    await prepare(
      reset.info,
      bytes,
      { action: `reset-${reset.method}`, password },
      signal,
    ),
    signal,
  );
}
export async function changeSettings(
  info: KeyInfo,
  current: string,
  update: Update,
  signal: AbortSignal,
) {
  const bytes = await readBox(info, "password", current, signal);
  return commit(await prepare(info, bytes, update, signal), signal);
}
