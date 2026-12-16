import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OUTBOUND_EVENT_ENUM_TO_NAME,
  OUTBOUND_EVENT_NAME_TO_ENUM,
  OUTBOUND_EVENT_SPECS,
} from "./event-spec";
import {
  signOutboundEvent,
  verifyOutboundSignature,
} from "./webhook-signing.util";

/**
 * DP-002 — the outbound webhook contract as receivers rely on it
 * (docs/developer-platform/COMPATIBILITY.md §3.8): the event names, the
 * signature scheme and its header format. The envelope and the delivery
 * headers are checked where they are built, in
 * `packages/services/.../custom-integration-webhook.contract.spec.ts`.
 */

/** Events the published n8n node 0.1.2 offers in its trigger. */
const N8N_TRIGGER_EVENTS = [
  "call.completed",
  "call.outcome.updated",
  "call.failed",
  "call.missed",
  "recording.ready",
  "meeting.created",
  "callback.created",
  "note.created",
  "dnc.created",
];

/** Qualification events the unreleased node candidate (0.2.0-rc.1) relies on. */
const QUALIFICATION_EVENTS = [
  "lead.qualification.completed",
  "lead.qualification.updated",
  "lead.qualified",
  "lead.disqualified",
];

/**
 * The verification the published n8n node runs on every delivery
 * (`dist/lib/utils/webhook.js` of n8n-nodes-ringee@0.1.2), reproduced here so
 * a change on Ringee's side that the installed node would reject fails.
 */
function n8nNodeVerifies(input: {
  secret: string;
  signatureHeader: string;
  rawBody: string;
  nowMs: number;
  toleranceSeconds?: number;
}): boolean {
  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of input.signatureHeader.split(",")) {
    const [key, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (key === "t" && /^\d{1,12}$/.test(value)) timestamp = value;
    if (key === "v1" && /^[0-9a-f]{64}$/i.test(value))
      signatures.push(value.toLowerCase());
  }
  if (!timestamp || signatures.length === 0) return false;
  const now = Math.floor(input.nowMs / 1000);
  if (Math.abs(now - Number(timestamp)) > (input.toleranceSeconds ?? 300))
    return false;
  const expected = createHmac("sha256", input.secret)
    .update(`${timestamp}.`)
    .update(Buffer.from(input.rawBody, "utf8"))
    .digest();
  return signatures.some((candidate) => {
    const given = Buffer.from(candidate, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

describe("outbound event names", () => {
  it("are exactly the node's nine events plus the four qualification events", () => {
    expect(Object.keys(OUTBOUND_EVENT_NAME_TO_ENUM).sort()).toEqual(
      [...N8N_TRIGGER_EVENTS, ...QUALIFICATION_EVENTS].sort(),
    );
  });

  it("map one to one onto the CustomIntegrationEventType enum in the schema", () => {
    const schema = readFileSync(
      resolve(__dirname, "../../../database/prisma/schema.prisma"),
      "utf8",
    );
    const body = /enum CustomIntegrationEventType \{([^}]*)\}/.exec(schema);
    expect(body, "enum CustomIntegrationEventType").not.toBeNull();
    const enumValues = body![1]!
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter(Boolean)
      .sort();
    expect(Object.values(OUTBOUND_EVENT_NAME_TO_ENUM).sort()).toEqual(
      enumValues,
    );
    for (const [name, value] of Object.entries(OUTBOUND_EVENT_NAME_TO_ENUM)) {
      expect(
        OUTBOUND_EVENT_ENUM_TO_NAME[
          value as keyof typeof OUTBOUND_EVENT_ENUM_TO_NAME
        ],
      ).toBe(name);
    }
  });

  it("are each documented in the event spec the dashboard renders", () => {
    const documented = OUTBOUND_EVENT_SPECS.filter(
      (spec) => spec.direction === "outbound",
    ).map((spec) => spec.name);
    expect([...documented].sort()).toEqual(
      Object.keys(OUTBOUND_EVENT_NAME_TO_ENUM).sort(),
    );
  });
});

describe("webhook signature (Ringee-Signature)", () => {
  const secret = "whsec_contract_vector";
  const body =
    '{"event":"call.completed","eventId":"evt_0123456789abcdef0123456789abcdef","occurredAt":"2025-12-10T12:00:00.000Z","workspaceId":"org-1","integrationId":"integration-1","data":{"callId":"call-1"}}';
  const at = new Date("2025-12-10T12:00:00.000Z");

  it("signs a fixed vector to the known value", () => {
    // HMAC-SHA256(secret, "<unix seconds>.<raw body>"), hex. Recomputed by
    // hand, never by the code under test.
    const signed = signOutboundEvent(body, secret, at);
    expect(signed).toEqual({
      signatureHeader:
        "t=1765368000,v1=3f8aa30b39015528842225954dbd3eec8aa729434b0235cad7e7527291873104",
      timestampHeader: "1765368000",
      signature:
        "3f8aa30b39015528842225954dbd3eec8aa729434b0235cad7e7527291873104",
    });
  });

  it("is accepted by the published n8n node's verification, within ±300 s", () => {
    const { signatureHeader } = signOutboundEvent(body, secret, at);
    const nowMs = at.getTime();
    expect(
      n8nNodeVerifies({ secret, signatureHeader, rawBody: body, nowMs }),
    ).toBe(true);
    expect(
      n8nNodeVerifies({
        secret,
        signatureHeader,
        rawBody: body,
        nowMs: nowMs + 299_000,
      }),
    ).toBe(true);
  });

  it("is refused for a changed body, another secret or a stale timestamp (negative checks)", () => {
    const { signatureHeader } = signOutboundEvent(body, secret, at);
    const nowMs = at.getTime();
    expect(
      n8nNodeVerifies({
        secret,
        signatureHeader,
        rawBody: body.replace("call-1", "call-2"),
        nowMs,
      }),
    ).toBe(false);
    expect(
      n8nNodeVerifies({
        secret: "whsec_other",
        signatureHeader,
        rawBody: body,
        nowMs,
      }),
    ).toBe(false);
    expect(
      n8nNodeVerifies({
        secret,
        signatureHeader,
        rawBody: body,
        nowMs: nowMs + 301_000,
      }),
    ).toBe(false);
  });

  it("agrees with Ringee's own verification helper", () => {
    const signed = signOutboundEvent(body, secret, at);
    expect(
      verifyOutboundSignature(
        body,
        secret,
        signed.timestampHeader,
        signed.signature,
      ),
    ).toBe(true);
    expect(
      verifyOutboundSignature(
        `${body} `,
        secret,
        signed.timestampHeader,
        signed.signature,
      ),
    ).toBe(false);
  });
});
