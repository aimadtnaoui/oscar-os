export async function stopLocalPush(device?: string) {
  try {
    const sub = await (
      await navigator.serviceWorker?.getRegistration()
    )?.pushManager?.getSubscription();
    if (!sub) return;
    // A late response for an old endpoint must not detach a replacement.
    if (device) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(sub.endpoint),
      );
      const id = Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (id !== device) return;
    }
    await sub.unsubscribe();
  } catch {
    /* The server revokes the device independently. */
  }
}
