import { createHash } from "node:crypto";

/** Correlates an outbound activity with a Ringee outbox entry without exposing its internal IDs. */
export function crmActivityReference(key: string): string {
  return `Ringee ID ${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}
