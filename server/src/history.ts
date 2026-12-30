import { createHmac, timingSafeEqual } from "node:crypto";

// Bind inverse commands to the authenticated session. No persistent snapshots,
// per-process keys, or client-provided SQL/field names.
export function receipt(session: string, domain: string, source: unknown) {
  return createHmac("sha256", session)
    .update(JSON.stringify([domain, source]))
    .digest("hex");
}
export function issued(
  session: string,
  domain: string,
  source: unknown,
  signature: string,
) {
  return (
    /^[a-f0-9]{64}$/.test(signature) &&
    timingSafeEqual(
      Buffer.from(receipt(session, domain, source)),
      Buffer.from(signature),
    )
  );
}
