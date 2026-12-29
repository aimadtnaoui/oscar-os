import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Request } from "express";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  attemptSchema,
  configSchema,
  methodSchema,
  type AttemptResult,
  type Enrollment,
  type KeyInfo,
  type Keys,
  type Method,
} from "../../../shared/vault-access.js";
import { requireVault } from "./files.js";

export function readPepper() {
  const secret = process.env.VAULT_PEPPER;
  return secret && /^[a-fA-F0-9]{64}$/.test(secret)
    ? Buffer.from(secret, "hex")
    : undefined;
}
const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
function grant(req: Request, keys: Keys | null) {
  const match = /^Vault ([1-9]\d*)\.([A-Za-z0-9+/]{43}=)$/.exec(
    req.get("authorization") ?? "",
  );
  requireVault(keys && match && String(keys.revision) === match[1], 412);
  return digest(Buffer.from(match[2]!, "base64"));
}
export function authorize(req: Request, keys: Keys | null, recovery = false) {
  const hash = grant(req, keys);
  const expected = recovery ? keys!.doc.recoveryHash : keys!.doc.accessHash;
  requireVault(timingSafeEqual(Buffer.from(hash), Buffer.from(expected)), 412);
}
export async function describe(
  c: PoolConnection,
  keys: Keys | null,
  ready: boolean,
): Promise<KeyInfo> {
  const info: KeyInfo = { keys, ready, salts: {}, disabled: false };
  const [rows] = await c.execute<RowDataPacket[]>(
    "SELECT method_name,salt,failures FROM vault_methods",
  );
  for (const row of rows) {
    const method = methodSchema.parse(row.method_name);
    info.salts[method] = row.salt;
    if (method === "question") info.disabled = row.failures >= 3;
  }
  requireVault(
    keys?.doc.version === 3 ? !!info.salts.password : !rows.length,
    503,
  );
  return info;
}

// No low-entropy verifier or client envelope is persisted outside the
// authenticated outer layer. The client key is separate from its proof.
const aad = (name: Method, salt: string) =>
  Buffer.from("oscar-method-v1/" + name + "/" + salt);
type Sealed = { hash: string; box: string; proofHash: string }[];
async function store(
  c: PoolConnection,
  pepper: Buffer,
  name: Method,
  { salt, variants }: Enrollment,
) {
  const entries: Sealed = variants.map(({ hash, box, proof }) => ({
    hash,
    box,
    proofHash: digest(proof),
  }));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", pepper, iv);
  cipher.setAAD(aad(name, salt));
  const data = Buffer.concat([
    iv,
    cipher.update(JSON.stringify(entries)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
  await c.execute(
    `INSERT INTO vault_methods(method_name,salt,protected_data,failures,retry_ms,verified_until)
 VALUES(?,?,?,0,0,0) ON DUPLICATE KEY UPDATE salt=?, protected_data=?, failures=0,retry_ms=0,verified_session=NULL,verified_until=0`,
    [name, salt, data, salt, data],
  );
}
function unseal(pepper: Buffer, name: Method, row: RowDataPacket): Sealed {
  const data = Buffer.from(row.protected_data, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    pepper,
    data.subarray(0, 12),
  );
  decipher.setAAD(aad(name, row.salt));
  decipher.setAuthTag(data.subarray(-16));
  return JSON.parse(
    Buffer.concat([
      decipher.update(data.subarray(12, -16)),
      decipher.final(),
    ]).toString(),
  );
}
async function locked(c: PoolConnection, name: Method) {
  const [rows] = await c.execute<RowDataPacket[]>(
    "SELECT * FROM vault_methods WHERE method_name=? FOR UPDATE",
    [name],
  );
  requireVault(rows[0], 409);
  return rows[0];
}
function binding(session: string, revision: number, hash: string) {
  return digest([session, revision, hash].join("/"));
}
// Called under the owner and key row locks. A failed guess must commit its
// counter, so return an outcome instead of throwing from the transaction.
export async function attempt(
  c: PoolConnection,
  keys: Keys | null,
  req: Request,
  session: string,
  pepper?: Buffer,
): Promise<AttemptResult> {
  requireVault(pepper, 503);
  const { revision, method, proof } = attemptSchema.parse(req.body);
  requireVault(keys?.revision === revision && keys.doc.version === 3, 412);
  const row = await locked(c, method);
  const question = method === "question";
  if (question && row.failures >= 3) return { error: "disabled" };
  if (Number(row.retry_ms) > Date.now()) return { error: "wait" };
  const check = Buffer.from(digest(proof));
  let found: Sealed[number] | undefined;
  for (const variant of unseal(pepper, method, row)) {
    if (timingSafeEqual(check, Buffer.from(variant.proofHash))) found = variant;
  }
  if (!found) {
    const failures = row.failures + 1;
    const retry =
      !question && failures >= 5
        ? Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(failures - 5, 7))
        : 0;
    await c.execute(
      "UPDATE vault_methods SET failures=?,retry_ms=? WHERE method_name=?",
      [failures, retry, method],
    );
    return {
      error:
        question && failures >= 3 ? "disabled" : retry ? "wait" : "invalid",
    };
  }
  // A reset also requires the random grant INSIDE the matched envelope.
  // Bind it to this owner session and revision for five minutes.
  const reset = method !== "password";
  await c.execute(
    "UPDATE vault_methods SET failures=?,retry_ms=0,verified_session=?,verified_until=? WHERE method_name=?",
    [
      question ? row.failures : 0,
      reset ? binding(session, revision, found.hash) : null,
      reset ? Date.now() + 300000 : 0,
      method,
    ],
  );
  return { box: found.box };
}
export async function configure(
  c: PoolConnection,
  keys: Keys | null,
  req: Request,
  session: string,
  pepper?: Buffer,
) {
  requireVault(pepper, 503);
  const change = configSchema.parse(req.body);
  const { action, revision, password } = change;
  const accessHash = password.variants[0]!.hash;
  requireVault((keys?.revision ?? 0) === revision, 412);
  if (!keys) {
    requireVault(action === "create", 409);
    const [rows] = await c.execute<RowDataPacket[]>(
      "SELECT 1 FROM vault_records WHERE section_name IN ('security','security_bin') LIMIT 1",
    );
    requireVault(!rows.length, 503);
    await describe(c, null, true);
  } else {
    requireVault(
      action !== "create" && accessHash !== keys.doc.accessHash,
      409,
    );
    if (action === "reset-key") authorize(req, keys, true);
    else if (action === "reset-word" || action === "reset-question") {
      const name = action === "reset-word" ? "word" : "question";
      const row = await locked(c, name);
      requireVault(
        (name !== "question" || row.failures < 3) &&
          Number(row.verified_until) > Date.now() &&
          row.verified_session === binding(session, revision, grant(req, keys)),
        412,
      );
    } else authorize(req, keys);
  }
  const recovery =
    "recovery" in change
      ? change.recovery
      : { box: keys!.doc.recoveryBox, hash: keys!.doc.recoveryHash };
  if (action === "key")
    requireVault(recovery.hash !== keys!.doc.recoveryHash, 409);
  const payload = JSON.stringify({
    kind: "keys",
    version: 3,
    accessHash,
    recoveryHash: recovery.hash,
    recoveryBox: recovery.box,
  });
  await store(c, pepper, "password", password);
  if (action === "word" || action === "question")
    await store(c, pepper, action, change.method);
  if (action === "enable") {
    requireVault((await locked(c, "question")).failures >= 3, 409);
    await c.execute(
      "UPDATE vault_methods SET failures=0 WHERE method_name='question'",
    );
  }
  await c.execute(
    "UPDATE vault_methods SET verified_session=NULL,verified_until=0 WHERE verified_session IS NOT NULL",
  );
  if (keys)
    await c.execute(
      "UPDATE vault_records SET revision=revision+1,request_key=?,payload=? WHERE record_key='keys'",
      [randomUUID(), payload],
    );
  else
    await c.execute(
      "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES('keys','security',1,?,?)",
      [randomUUID(), payload],
    );
  return { revision: revision + 1 };
}
