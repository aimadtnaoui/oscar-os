export async function stopLocalPush() {
  try {
    const sub = await (
      await navigator.serviceWorker?.getRegistration()
    )?.pushManager?.getSubscription();
    await sub?.unsubscribe();
  } catch {
    /* The server revokes the device independently. */
  }
}
