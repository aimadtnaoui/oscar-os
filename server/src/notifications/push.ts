import {
  createHash,
  createECDH,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  ECDH,
} from "node:crypto";
import { request } from "node:https";
import { generateRequestDetails } from "web-push";
import {
  subscription,
  type Subscription,
} from "../../../shared/notifications.js";

export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function validSubscription(sub: Subscription) {
  try {
    const u = new URL(sub.endpoint);
    const trusted =
      [
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "push.services.mozilla.com",
        "web.push.apple.com",
      ].includes(u.hostname) || u.hostname.endsWith(".notify.windows.com");
    if (
      !trusted ||
      u.protocol !== "https:" ||
      u.port ||
      u.hash ||
      u.username ||
      u.password ||
      u.pathname.length < 2
    )
      return false;
    const key = Buffer.from(sub.keys.p256dh, "base64url");
    return (
      key[0] === 4 &&
      key.length === 65 &&
      ECDH.convertKey(key, "prime256v1", undefined, "hex") ===
        key.toString("hex") &&
      Buffer.from(sub.keys.auth, "base64url").length === 16
    );
  } catch {
    return false;
  }
}

export function vapid(env = process.env) {
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = env;
  if (
    !publicKey ||
    !privateKey ||
    !subject ||
    !/^([\w-]{43})$/.test(privateKey) ||
    !/^https:\/\/[^\s@]+$|^mailto:[^\s@]+@[^\s@]+$/.test(subject)
  )
    return;
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
    if (pair.getPublicKey().toString("base64url") !== publicKey) return;
    return { publicKey, privateKey, subject };
  } catch {
    return;
  }
}
export type Keys = NonNullable<ReturnType<typeof vapid>>;
const storageKey = (keys: Keys) =>
  Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(keys.privateKey, "base64url"),
      "oscar",
      "push-subscription-v1",
      32,
    ),
  );
export function seal(sub: Subscription, keys: Keys) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", storageKey(keys), iv);
  cipher.setAAD(Buffer.from(hash(sub.endpoint)));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(sub)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}
function open(id: string, sealed: string, keys: Keys) {
  const b = Buffer.from(sealed, "base64url");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    storageKey(keys),
    b.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(b.subarray(12, 28));
  const sub = subscription.parse(
    JSON.parse(
      Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]).toString(),
    ),
  );
  if (!validSubscription(sub)) throw Error();
  return sub;
}
export type Outcome = "sent" | "expired" | "retry" | "failed" | "unknown";
export type Sender = (
  id: string,
  sealed: string,
  keys: Keys,
  test: boolean,
) => Promise<Outcome>;
export function packet(id: string, sealed: string, keys: Keys, test: boolean) {
  return generateRequestDetails(
    open(id, sealed, keys),
    test ? "test" : "inbox",
    {
      TTL: 120,
      ...(test ? { urgency: "high" as const } : {}),
      topic: test ? "oscar-test" : "oscar-inbox",
      vapidDetails: keys,
      contentEncoding: "aes128gcm",
    },
  );
}
export function outcome(code: number): Outcome {
  if (code >= 200 && code < 300) return "sent";
  if (code === 410 || code === 404) return "expired";
  if (code === 429 || code === 408 || code >= 500) return "retry";
  return "failed";
}
export const send: Sender = async (id, sealed, keys, test) => {
  try {
    const { endpoint, headers, body } = packet(id, sealed, keys, test);
    // Bounded HTTPS request, no redirects, no provider text in logs or storage.
    return await new Promise<Outcome>((resolve) => {
      let connected = false;
      const req = request(
        endpoint,
        {
          method: "POST",
          headers,
          agent: false,
          signal: AbortSignal.timeout(4500),
        },
        (res) => {
          res.destroy();
          resolve(outcome(res.statusCode ?? 0));
        },
      );
      req.on("socket", (s) =>
        s.once("secureConnect", () => {
          connected = true;
        }),
      );
      req.on("error", () => resolve(connected ? "unknown" : "retry"));
      req.end(body);
    });
  } catch {
    return "failed";
  }
};
