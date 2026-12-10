/// <reference types="node" />

import "reflect-metadata";

import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { apiConfiguration } from "@ringee/configuration";
import { CallStatus } from "@ringee/database";
import { CustomIntegrationDeliveryService } from "./custom-integration-delivery.service";
import { CustomIntegrationOutboundService } from "./custom-integration-outbound.service";

/**
 * DP-002 — what a webhook receiver (the n8n trigger, a customer's endpoint)
 * relies on, checked where it is produced: the envelope
 * `{ event, eventId, occurredAt, workspaceId, integrationId, data }`, the
 * actors AI-call events carry, and the delivery itself — method, headers and a
 * signature the published n8n node accepts, with the same `eventId` on every
 * attempt. See docs/developer-platform/COMPATIBILITY.md §3.8. The event names
 * and the signature vector are in
 * packages/platform/src/custom-integrations/webhook-contract.test.ts.
 */

const ENVELOPE_KEYS = [
  "data",
  "event",
  "eventId",
  "integrationId",
  "occurredAt",
  "workspaceId",
];

/** The published n8n node's check (n8n-nodes-ringee@0.1.2, ±300 s). */
function n8nNodeAccepts(
  secret: string,
  header: string,
  rawBody: string,
): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((part) => {
      const [key, ...rest] = part.trim().split("=");
      return [key, rest.join("=")];
    }),
  ) as Record<string, string | undefined>;
  if (!parts.t || !/^\d{1,12}$/.test(parts.t)) return false;
  if (!parts.v1 || !/^[0-9a-f]{64}$/i.test(parts.v1)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(parts.t)) > 300)
    return false;
  const expected = createHmac("sha256", secret)
    .update(`${parts.t}.${rawBody}`)
    .digest();
  const given = Buffer.from(parts.v1, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const at = new Date("2026-12-10T15:00:00.000Z");

/** A call as `findEventDetailForOwner` returns it, placed by an AI agent. */
const callDetailRow = {
  id: "call-1",
  userId: "user-1",
  organizationId: "org-1",
  fromNumber: "+13055550100",
  toNumber: "+13055550123",
  status: CallStatus.completed,
  direction: "outbound",
  source: "ai_voice_agent",
  startedAt: at,
  answeredAt: at,
  endedAt: new Date("2026-12-10T15:02:00.000Z"),
  createdAt: at,
  durationSeconds: 120,
  outcome: "meeting_booked",
  outcomeNote: null,
  dispositionId: null,
  dispositionName: null,
  contact: { id: "contact-1", phoneNumber: "+13055550123", name: "Ada" },
  user: { id: "user-1", firstName: "Ada", lastName: "Byron" },
  recordings: [],
  publicRecordings: [],
  callTranscriptions: [],
  aiVoiceAgentCall: null,
  meetings: [],
  callbacks: [],
  callAttempts: [],
};

function outboundService(
  integrations: Array<Record<string, unknown>>,
  deliveries: Array<Record<string, any>>,
) {
  return new CustomIntegrationOutboundService(
    { findActiveSubscribed: async () => integrations } as never,
    {
      enqueue: async (delivery: Record<string, unknown>) => {
        deliveries.push(delivery);
        return delivery;
      },
    } as never,
    {
      findByCallId: async () => ({
        id: "agent-call-1",
        agentId: "agent-1",
        callId: "call-1",
        userId: "user-1",
        organizationId: "org-1",
        metadata: { external_id: "crm-42" },
      }),
    } as never,
    {
      findById: async (id: string) => ({
        id,
        firstName: "Ada",
        lastName: "Byron",
        emails: [{ email: "ada@example.com", isPrimary: true }],
      }),
    } as never,
    {
      findRefForOwner: async () => ({ id: "agent-1", name: "Sofia" }),
    } as never,
    { findEventDetailForOwner: async () => callDetailRow } as never,
  );
}

describe("webhook envelope (DP-002)", () => {
  it("has exactly the six envelope keys, with the formats receivers parse", async () => {
    const deliveries: Array<Record<string, any>> = [];
    await outboundService(
      [
        {
          id: "integration-1",
          userId: "user-1",
          organizationId: "org-1",
          outboundUrl: "https://hooks.example/ringee",
        },
      ],
      deliveries,
    ).enqueue({
      ctx: { userId: "user-1", organizationId: "org-1" },
      eventEnum: "call_completed",
      subjectId: "call-1",
      data: { callId: "call-1" },
      occurredAt: at,
    });

    assert.equal(deliveries.length, 1);
    const envelope = deliveries[0]!.payload;
    assert.deepEqual(Object.keys(envelope).sort(), ENVELOPE_KEYS);
    assert.equal(envelope.event, "call.completed");
    assert.match(envelope.eventId, /^evt_[0-9a-f]{32}$/);
    assert.equal(envelope.occurredAt, "2026-12-10T15:00:00.000Z");
    assert.equal(envelope.workspaceId, "org-1");
    assert.equal(envelope.integrationId, "integration-1");
  });

  it("carries user, agent, externalId and call on an AI voice agent's call event", async () => {
    const deliveries: Array<Record<string, any>> = [];
    await outboundService(
      [
        {
          id: "integration-1",
          userId: "user-1",
          organizationId: "org-1",
          outboundUrl: "https://hooks.example/ringee",
        },
      ],
      deliveries,
    ).enqueue({
      ctx: { userId: "user-1", organizationId: "org-1" },
      eventEnum: "call_completed",
      subjectId: "call-1",
      data: { callId: "call-1" },
      occurredAt: at,
    });

    const data = deliveries[0]!.payload.data;
    assert.deepEqual(data.user, {
      id: "user-1",
      email: "ada@example.com",
      fullName: "Ada Byron",
    });
    assert.deepEqual(data.agent, { id: "agent-1", name: "Sofia" });
    assert.equal(data.externalId, "crm-42");
    assert.equal(data.call.callId, "call-1");
    for (const key of [
      "fromNumber",
      "toNumber",
      "status",
      "direction",
      "createdAt",
      "durationSeconds",
      "outcome",
    ]) {
      assert.ok(key in data.call, `data.call.${key}`);
    }
  });

  it("names a personal workspace by its owner", async () => {
    const deliveries: Array<Record<string, any>> = [];
    await outboundService(
      [
        {
          id: "integration-2",
          userId: "user-9",
          organizationId: null,
          outboundUrl: "https://hooks.example/personal",
        },
      ],
      deliveries,
    ).enqueue({
      ctx: { userId: "user-9", organizationId: null },
      eventEnum: "dnc_created",
      subjectId: "dnc-1",
      data: { phoneNumber: "+13055550123" },
    });
    assert.equal(deliveries[0]!.payload.workspaceId, "user-9");
    assert.equal(deliveries[0]!.payload.event, "dnc.created");
  });
});

describe("webhook delivery (DP-002)", () => {
  async function receiver(statuses = [200]) {
    const received: Array<{
      method?: string;
      headers: IncomingHttpHeaders;
      body: string;
    }> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ method: req.method, headers: req.headers, body });
        const status =
          statuses[Math.min(received.length - 1, statuses.length - 1)] ?? 200;
        res.writeHead(status).end(status === 200 ? "ok" : "retry");
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}/hooks`,
      received,
      close: () =>
        new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  /** Delivery runs against a local receiver, so private addresses are allowed for the test only. */
  async function withPrivateNetwork<T>(run: () => Promise<T>): Promise<T> {
    const config = apiConfiguration as {
      OUTBOUND_ALLOW_PRIVATE_NETWORK: boolean;
    };
    const previous = config.OUTBOUND_ALLOW_PRIVATE_NETWORK;
    config.OUTBOUND_ALLOW_PRIVATE_NETWORK = true;
    try {
      return await run();
    } finally {
      config.OUTBOUND_ALLOW_PRIVATE_NETWORK = previous;
    }
  }

  function deliveryService(url: string, payload: Record<string, unknown>) {
    const sent: string[] = [];
    const retries: Array<{ id: string; nextAttemptAt: Date; error: string }> =
      [];
    const delivery = {
      id: "delivery-1",
      integrationId: "integration-1",
      destinationUrl: url,
      payload,
      attemptCount: 0,
      status: "pending",
      nextAttemptAt: new Date(),
    };
    const service = new CustomIntegrationDeliveryService(
      {
        claimDueBatch: async (now: Date) =>
          delivery.status === "pending" && delivery.nextAttemptAt <= now
            ? [{ ...delivery }]
            : [],
        markSent: async (_id: string, signature: string) => {
          sent.push(signature);
          delivery.status = "sent";
        },
        markFailed: async () => {
          delivery.status = "failed";
        },
        scheduleRetry: async (
          id: string,
          nextAttemptAt: Date,
          error: string,
        ) => {
          retries.push({ id, nextAttemptAt, error });
          delivery.status = "pending";
          delivery.nextAttemptAt = nextAttemptAt;
          delivery.attemptCount++;
        },
      } as never,
      {
        findById: async () => ({
          id: "integration-1",
          userId: "user-1",
          organizationId: "org-1",
          status: "active",
          outboundUrl: url,
        }),
      } as never,
      { decryptSigningSecret: () => "whsec_contract" } as never,
      {} as never,
    );
    return { service, sent, retries, delivery };
  }

  it("retries a 500 response with the original eventId, body and valid signature, then records the 200 response as sent", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const hook = await receiver([500, 200]);
    try {
      const payload = {
        event: "call.completed",
        eventId: "evt_0123456789abcdef0123456789abcdef",
        occurredAt: "2026-12-10T15:00:00.000Z",
        workspaceId: "org-1",
        integrationId: "integration-1",
        data: { callId: "call-1" },
      };
      const { service, sent, retries, delivery } = deliveryService(
        hook.url,
        payload,
      );
      await withPrivateNetwork(async () => {
        const firstAttemptAt = Date.now();
        assert.equal(await service.drain(1), 1);
        assert.equal(sent.length, 0);
        assert.equal(retries.length, 1);
        assert.deepEqual(retries[0], {
          id: "delivery-1",
          nextAttemptAt: new Date(firstAttemptAt + 2_000),
          error: "non-2xx status 500",
        });
        assert.equal(delivery.status, "pending");
        assert.equal(delivery.attemptCount, 1);
        assert.equal(
          await service.drain(1),
          0,
          "retry must wait for its scheduled time",
        );
        t.mock.timers.tick(2_000);
        assert.equal(await service.drain(1), 1);
        assert.equal(delivery.status, "sent");
        assert.equal(
          await service.drain(1),
          0,
          "a sent delivery is no longer retryable",
        );
      });

      assert.equal(hook.received.length, 2, "two attempts");
      assert.equal(
        hook.received[1]!.body,
        hook.received[0]!.body,
        "retry preserves the exact stored body",
      );
      for (const attempt of hook.received) {
        assert.equal(attempt.method, "POST");
        assert.equal(attempt.headers["content-type"], "application/json");
        assert.equal(attempt.headers["user-agent"], "Ringee-Webhooks/1.0");
        const signature = String(attempt.headers["ringee-signature"]);
        const timestamp = String(attempt.headers["ringee-timestamp"]);
        assert.match(signature, /^t=\d+,v1=[0-9a-f]{64}$/);
        assert.equal(signature.split(",")[0], `t=${timestamp}`);
        assert.ok(n8nNodeAccepts("whsec_contract", signature, attempt.body));
        // At least once: every attempt carries the same event, and the same eventId.
        assert.deepEqual(JSON.parse(attempt.body), payload);
      }
      assert.equal(
        sent.length,
        1,
        "only the successful retry is recorded as sent",
      );
    } finally {
      await hook.close();
    }
  });

  it("sends the dashboard's test event as test.ping in the same envelope", async () => {
    const hook = await receiver();
    try {
      const { service } = deliveryService(hook.url, {});
      const result = await withPrivateNetwork(() =>
        service.sendTest("integration-1"),
      );
      assert.equal(result.ok, true);
      const body = JSON.parse(hook.received[0]!.body);
      assert.deepEqual(Object.keys(body).sort(), ENVELOPE_KEYS);
      assert.equal(body.event, "test.ping");
      assert.ok(
        n8nNodeAccepts(
          "whsec_contract",
          String(hook.received[0]!.headers["ringee-signature"]),
          hook.received[0]!.body,
        ),
      );
    } finally {
      await hook.close();
    }
  });

  it("would notice a signature over anything but the exact body (negative check)", () => {
    const body = '{"event":"call.completed"}';
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", "whsec_contract")
      .update(`${t}.${body}`)
      .digest("hex");
    assert.equal(
      n8nNodeAccepts("whsec_contract", `t=${t},v1=${v1}`, `${body}\n`),
      false,
    );
  });
});
