import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";

// Fixed parameters for v1. No work factors come from a request or a stored hash.
const encoded = /^s1\.([0-9a-f]{32})\.([0-9a-f]{128})$/;
export const password = z
  .string()
  .min(15)
  .max(256)
  .refine((value) => value.trim().length >= 15);
export function validHash(hash: string | undefined): hash is string {
  return !!hash && encoded.test(hash);
}

function derive(value: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      value,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

export async function hashPassword(value: string) {
  if (!password.safeParse(value).success) throw new Error("Invalid passphrase");
  const salt = randomBytes(16);
  const key = await derive(value, salt);
  return `s1.${salt.toString("hex")}.${key.toString("hex")}`;
}

export async function verifyPassword(value: string, hash: string) {
  const parts = encoded.exec(hash);
  if (!parts?.[1] || !parts[2]) return false;
  const key = await derive(value, Buffer.from(parts[1], "hex"));
  return timingSafeEqual(key, Buffer.from(parts[2], "hex"));
}
