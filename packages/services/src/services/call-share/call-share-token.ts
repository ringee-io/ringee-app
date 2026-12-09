import { createHash, randomBytes } from "node:crypto";

/**
 * Shared-call link tokens (CALL-017): the magic-link standard (SESS-001) —
 * 32 random bytes, URL-safe base64 — so a token is 43 characters, and the
 * analytics path scrubber reads a segment that long as a token.
 */
export function newShareToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What is stored and looked up: never the token itself. */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The shape of a token this server issued; anything else is refused unread. */
export function isShareTokenShape(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}
