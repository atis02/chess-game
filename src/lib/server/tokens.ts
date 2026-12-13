import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** 256 bits of CSPRNG output, base64url encoded (43 chars). */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests. */
export function hashesEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** Shape check before hashing, so garbage input is rejected cheaply. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
