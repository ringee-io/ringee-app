import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyHubSpotWebhook } from "./hubspot.webhook";

const config = {
  clientSecret: "test-secret",
  backendUrl: "https://api.ringee.test",
};
const event = {
  eventId: 1,
  subscriptionId: 2,
  portalId: 3,
  objectId: 4,
  occurredAt: 1797782400000,
  subscriptionType: "object.propertyChange",
  objectTypeId: "0-2",
  propertyName: "domain",
};

function signV1(body: Buffer) {
  return createHash("sha256")
    .update(config.clientSecret)
    .update(body)
    .digest("hex");
}

function signV3(body: Buffer, timestamp: string) {
  return createHmac("sha256", config.clientSecret)
    .update(`POST${config.backendUrl}/api/crm/hubspot/webhook`)
    .update(body)
    .update(timestamp)
    .digest("base64");
}

describe("HubSpot webhook verification", () => {
  it("authenticates a v1 CRM event and recognizes retry attempts as the same event", () => {
    const first = Buffer.from(JSON.stringify([{ ...event, attemptNumber: 0 }]));
    const retry = Buffer.from(JSON.stringify([{ ...event, attemptNumber: 1 }]));
    const verified = verifyHubSpotWebhook(
      first,
      { version: "v1", signatureV1: signV1(first) },
      config,
    );
    expect(verified).toMatchObject([
      { externalAccountId: "3", externalId: "4", recordType: "company" },
    ]);
    expect(
      verifyHubSpotWebhook(
        retry,
        { version: "v1", signatureV1: signV1(retry) },
        config,
      ),
    ).toEqual(verified);
  });

  it("verifies v3 against the configured URL and rejects tampering, stale timestamps and downgrade", () => {
    const body = Buffer.from(
      JSON.stringify([{ ...event, subscriptionType: "contact.creation" }]),
    );
    const timestamp = String(Date.now());
    const signatureV3 = signV3(body, timestamp);
    const stale = String(Date.now() - 10 * 60_000);
    expect(
      verifyHubSpotWebhook(body, { signatureV3, timestamp }, config)[0]
        .recordType,
    ).toBe("person");
    expect(() =>
      verifyHubSpotWebhook(
        body,
        { signatureV3: signV3(body, stale), timestamp: stale },
        config,
      ),
    ).toThrow("invalid HubSpot webhook signature");
    expect(() =>
      verifyHubSpotWebhook(
        Buffer.concat([body, Buffer.from(" ")]),
        { signatureV3, timestamp },
        config,
      ),
    ).toThrow("invalid HubSpot webhook signature");
    expect(() =>
      verifyHubSpotWebhook(
        body,
        {
          signatureV3: "invalid",
          timestamp,
          signatureV1: signV1(body),
          version: "v1",
        },
        config,
      ),
    ).toThrow("invalid HubSpot webhook signature");
  });
});
