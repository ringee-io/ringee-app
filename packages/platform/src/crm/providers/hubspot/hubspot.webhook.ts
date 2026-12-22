import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

type SignatureHeaders = {
  signatureV3?: string;
  timestamp?: string;
  version?: string;
  signatureV1?: string;
};

type HubSpotRecordEvent = {
  externalAccountId: string;
  externalId: string;
  recordType: "person" | "company";
  eventId: string;
};

/** Project webhooks can arrive with the CRM v1 signature or the v3 envelope. */
export function verifyHubSpotWebhook(
  body: Buffer | undefined,
  headers: SignatureHeaders,
  config: { clientSecret?: string; backendUrl?: string },
): HubSpotRecordEvent[] {
  if (!body?.length || body.length > 512 * 1024)
    throw new BadRequestException("invalid HubSpot webhook body");
  if (
    !config.clientSecret ||
    !matchesSignature(body, headers, config.clientSecret, config.backendUrl)
  ) {
    throw new UnauthorizedException("invalid HubSpot webhook signature");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    throw new BadRequestException("invalid HubSpot webhook payload");
  }
  if (!Array.isArray(payload) || payload.length > 100)
    throw new BadRequestException("invalid HubSpot webhook batch");
  return payload.flatMap((event: unknown) => {
    if (!event || typeof event !== "object") return [];
    const {
      subscriptionType,
      objectTypeId,
      portalId,
      objectId,
      occurredAt,
      subscriptionId,
      eventId,
      propertyName,
    } = event as Record<string, unknown>;
    const generic =
      subscriptionType === "object.creation" ||
      subscriptionType === "object.propertyChange";
    const isContact =
      subscriptionType === "contact.creation" ||
      subscriptionType === "contact.propertyChange" ||
      (generic && objectTypeId === "0-1");
    const isCompany =
      subscriptionType === "company.creation" ||
      subscriptionType === "company.propertyChange" ||
      (generic && objectTypeId === "0-2");
    if (!isContact && !isCompany) return [];
    if (
      !isId(portalId) ||
      !isId(objectId) ||
      !isId(occurredAt) ||
      !isId(subscriptionId) ||
      !isId(eventId)
    ) {
      throw new BadRequestException("invalid HubSpot record event");
    }
    // HubSpot event IDs are not unique on their own. Exclude attemptNumber so retries share a key.
    const deliveryKey = createHash("sha256")
      .update(
        JSON.stringify([
          portalId,
          objectId,
          occurredAt,
          subscriptionId,
          eventId,
          subscriptionType,
          propertyName,
        ]),
      )
      .digest("hex");
    return [
      {
        externalAccountId: String(portalId),
        externalId: String(objectId),
        eventId: deliveryKey,
        recordType: isContact ? "person" : "company",
      },
    ];
  });
}

function isId(value: unknown): value is number | string {
  return (
    (typeof value === "number" && Number.isSafeInteger(value)) ||
    (typeof value === "string" && /^\d{1,18}$/.test(value))
  );
}

function matchesSignature(
  body: Buffer,
  headers: SignatureHeaders,
  secret: string,
  backendUrl?: string,
): boolean {
  if (headers.signatureV3 !== undefined) {
    const timestamp = headers.timestamp;
    if (
      !backendUrl ||
      !timestamp ||
      !/^\d{13}$/.test(timestamp) ||
      Math.abs(Date.now() - Number(timestamp)) > MAX_CLOCK_SKEW_MS ||
      !/^[\da-zA-Z+/]{43}=$/.test(headers.signatureV3)
    )
      return false;
    const url = new URL("/api/crm/hubspot/webhook", backendUrl);
    const expected = createHmac("sha256", secret)
      .update(`POST${url.href}`)
      .update(body)
      .update(timestamp)
      .digest();
    return timingSafeEqual(
      expected,
      Buffer.from(headers.signatureV3, "base64"),
    );
  }
  if (
    headers.version !== "v1" ||
    !headers.signatureV1 ||
    !/^[\da-f]{64}$/i.test(headers.signatureV1)
  )
    return false;
  // HubSpot's v1 wire signature is SHA-256 over the client secret and raw body.
  const expected = createHash("sha256").update(secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(headers.signatureV1, "hex"));
}
