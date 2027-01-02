import { registerWorker } from "../pwa";
import {
  ActivationError,
  activationFailure,
  registrationReason,
  type ActivationStage,
} from "./activationDiagnostic";

async function step<T>(stage: ActivationStage, work: () => Promise<T>) {
  try {
    return await work();
  } catch (cause) {
    if (cause instanceof ActivationError) throw cause;
    throw activationFailure(stage, cause);
  }
}

async function worker() {
  const sw = navigator.serviceWorker;
  const reg = await step(
    "SW",
    async () => (await sw.getRegistration("/")) ?? (await registerWorker()),
  );
  if (!reg) throw activationFailure("MISSING", null);
  if (reg.scope !== location.origin + "/")
    throw activationFailure("SCOPE", null);
  // ready can resolve during activation, or never resolve after a failed install.
  if (reg.active?.state !== "activated") {
    await step(
      "INACTIVE",
      () =>
        new Promise<void>((resolve, reject) => {
          const candidate = reg.active ?? reg.installing ?? reg.waiting;
          if (!candidate) return reject();
          const timer = window.setTimeout(() => finish(false), 8000);
          function finish(ok: boolean) {
            clearTimeout(timer);
            candidate?.removeEventListener("statechange", check);
            if (ok) resolve();
            else reject();
          }
          function check() {
            if (reg.active?.state === "activated") finish(true);
            else if (candidate?.state === "redundant") finish(false);
          }
          candidate.addEventListener("statechange", check);
          void sw.ready.then(check, () => finish(false));
          check();
        }),
    );
  }
  if (reg.active?.scriptURL !== location.origin + "/sw.js")
    throw activationFailure("SCOPE", null);
  return reg.pushManager;
}

function compare(sub: PushSubscription, key: Uint8Array) {
  const raw = sub.options?.applicationServerKey;
  if (!raw) return "unknown";
  const bytes = new Uint8Array(raw);
  return bytes.length === key.length && key.every((v, i) => bytes[i] === v)
    ? "same"
    : "different";
}
const expired = (sub: PushSubscription) =>
  sub.expirationTime != null && sub.expirationTime <= Date.now();

async function detach(manager: PushManager, old: PushSubscription) {
  await step("UNSUB", async () => {
    await old.unsubscribe();
    // A false result can also mean the old subscription was already gone.
    if (await manager.getSubscription())
      throw new DOMException("", "InvalidStateError");
  });
}

async function localSubscription(key: Uint8Array<ArrayBuffer>) {
  for (let attempt = 0; ; attempt++) {
    if (!navigator.onLine)
      throw activationFailure("OFFLINE", new DOMException("", "NetworkError"));
    const manager = await worker();
    const existing = await step("LOOKUP", () => manager.getSubscription());
    if (existing) {
      const match = compare(existing, key);
      if (expired(existing) || match === "different") {
        await detach(manager, existing);
      } else if (match === "same") {
        return existing;
      }
      // A hidden key is not evidence of a conflict. Let the browser reconcile it.
    }
    try {
      return await manager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
    } catch (error) {
      // An interrupted provider request can still leave a usable subscription.
      // Re-read before retrying once. Never retry the permission prompt or API.
      const reason = registrationReason(error);
      if (
        !attempt &&
        reason === "CONFLICT" &&
        existing &&
        compare(existing, key) === "unknown" &&
        error instanceof DOMException &&
        error.name === "InvalidStateError"
      ) {
        // An explicit browser mismatch is stronger evidence than a hidden key.
        const current = await step("LOOKUP", () => manager.getSubscription());
        if (
          current &&
          current.endpoint === existing.endpoint &&
          compare(current, key) === "unknown"
        ) {
          await detach(manager, current);
          continue;
        }
      }
      const transient =
        error instanceof DOMException &&
        ["AbortError", "NetworkError", "InvalidStateError"].includes(
          error.name,
        ) &&
        ["NETWORK", "SERVICE", "WORKER", "UNKNOWN"].includes(reason);
      if (attempt || !transient || Notification.permission !== "granted")
        throw activationFailure("SUB", error);
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  }
}

export async function createSubscription(publicKey: string) {
  if (!window.isSecureContext)
    throw activationFailure("SW", new DOMException("", "SecurityError"));
  const permission =
    Notification.permission === "default"
      ? await step("PERMISSION", () => Notification.requestPermission())
      : Notification.permission;
  if (permission !== "granted")
    throw activationFailure(
      permission === "denied" ? "DENIED" : "DEFAULT",
      null,
    );

  const key = await step("VAPID", async () => {
    const value = publicKey.replaceAll("-", "+").replaceAll("_", "/");
    const bytes = Uint8Array.from(
      atob(value.padEnd(Math.ceil(value.length / 4) * 4, "=")),
      (c) => c.charCodeAt(0),
    );
    if (bytes.length !== 65 || bytes[0] !== 4)
      throw new DOMException("", "DataError");
    // Validate the uncompressed P-256 point before touching an old subscription.
    await crypto.subtle.importKey(
      "raw",
      bytes,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return bytes;
  });
  // One push registration per origin, including an installed PWA and Chrome tabs.
  const sub = await step("SW", async () =>
    navigator.locks
      ? await navigator.locks.request(
          "oscar-push",
          { ifAvailable: true },
          (lock) => {
            if (!lock)
              throw activationFailure(
                "BUSY",
                new DOMException("", "InvalidStateError"),
              );
            return localSubscription(key);
          },
        )
      : await localSubscription(key),
  );
  return step("DATA", async () => {
    const { endpoint, keys } = sub.toJSON();
    if (
      !endpoint ||
      !keys?.auth ||
      !keys.p256dh ||
      expired(sub) ||
      compare(sub, key) === "different"
    )
      throw new DOMException("", "DataError");
    return { endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } };
  });
}
