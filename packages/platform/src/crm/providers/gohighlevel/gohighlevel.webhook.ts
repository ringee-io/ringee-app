import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import {
  createHash,
  createPublicKey,
  type KeyObject,
  verify,
} from "node:crypto";

const ROTATED_AT = Date.parse("2026-12-21T07:30:00Z");

// HighLevel publishes both verification keys during its December 2026 rotation.
const newKey = createPublicKey({
  type: "spki",
  format: "der",
  key: Buffer.from(
    "MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=",
    "base64",
  ),
});
const retiringKey = createPublicKey({
  type: "spki",
  format: "der",
  key: Buffer.from(
    "MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=",
    "base64",
  ),
});

export function verifyGoHighLevelWebhook(
  rawBody: Buffer | undefined,
  signature: string | undefined,
  keys: readonly KeyObject[] = Date.now() < ROTATED_AT
    ? [newKey, retiringKey]
    : [newKey],
) {
  if (!rawBody?.length || rawBody.length > 512 * 1024) {
    throw new BadRequestException("invalid HighLevel webhook body");
  }
  if (
    !signature ||
    !/^[\da-zA-Z+/]{86}(?:==)?$/.test(signature) ||
    !keys.some((key) =>
      verify(null, rawBody, key, Buffer.from(signature, "base64")),
    )
  ) {
    throw new UnauthorizedException("invalid HighLevel webhook signature");
  }
  let payload: {
    type?: unknown;
    id?: unknown;
    locationId?: unknown;
    webhookId?: unknown;
  } | null;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new BadRequestException("invalid HighLevel webhook payload");
  }
  if (payload?.type !== "ContactCreate" && payload?.type !== "ContactUpdate")
    return null;
  if (!isProviderId(payload.id) || !isProviderId(payload.locationId)) {
    throw new BadRequestException("invalid HighLevel contact webhook");
  }
  return {
    externalAccountId: payload.locationId,
    externalId: payload.id,
    recordType: "person" as const,
    eventId: isProviderId(payload.webhookId)
      ? payload.webhookId
      : createHash("sha256").update(rawBody).digest("hex"),
  };
}

function isProviderId(value: unknown): value is string {
  return typeof value === "string" && /^[\da-zA-Z_-]{1,100}$/.test(value);
}
