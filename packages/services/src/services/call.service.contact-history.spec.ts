import "reflect-metadata";
import assert from "node:assert/strict";
import { it } from "node:test";
import { randomUUID } from "node:crypto";
import {
  DIAL_AUTHORIZATION_HEADER,
  signDialAuthorization,
  type TelephonyEvent,
} from "@ringee/platform";
import { CallService } from "./call.service";

function setup() {
  const ctx = { userId: randomUUID(), organizationId: randomUUID() };
  const contactId = randomUUID();
  const destination = "+12125550100";
  const callerId = "+12125550199";
  const writes: string[] = [];
  const refused: string[] = [];
  let storedCall: {
    id: string;
    callControlId: string;
    userId: string;
    organizationId: string;
  } | null = null;
  let markerReads = 0;
  let callerIdWrites = 0;
  let replays = 0;
  const state = { failLink: false, campaignOrg: ctx.organizationId };
  const linked: Array<{ attemptId: string; callId: string }> = [];
  let linkAttempts = 0;
  const service = Object.assign(Object.create(CallService.prototype), {
    logger: { log() {}, debug() {}, warn() {} },
    inboundRing: { handleControlledEvent: async () => false },
    handleDeskPhoneInboundLeg: async () => false,
    handleCarrierOutboundLeg: async () => false,
    handleVoicemailDropEvent: async () => false,
    voiceAgentResults: { handleTelephonyEvent: async () => false },
    ensureCallAffordable: async () => true,
    ensureNoConcurrentCall: async () => true,
    replayParkedCallEvents: async () => {
      replays++;
    },
    telephonyService: {
      hangupCall: async (id: string) => {
        refused.push(id);
      },
    },
    contactService: {
      findOrCreateByPhone: async (owner: unknown, phone: string) => {
        assert.deepEqual(owner, ctx);
        assert.equal(phone, destination);
        writes.push("contact");
        return { id: contactId };
      },
    },
    callerIdRotationService: {
      registerOutboundCall: async () => {
        callerIdWrites++;
        return null;
      },
    },
    inboxTimelineService: { ensureThreadForCall: async () => {} },
    callAttemptService: {
      resolveCampaignLeg: async () => ({ organizationId: state.campaignOrg }),
      handleWebhookEvent: async (
        attemptId: string,
        _type: string,
        call: { id: string },
      ) => {
        linkAttempts++;
        if (state.failLink) throw new Error("link temporarily unavailable");
        linked.push({ attemptId, callId: call.id });
      },
    },
    callRepository: {
      findByControlId: async (id: string) => {
        markerReads++;
        return storedCall?.callControlId === id ? storedCall : null;
      },
      createCall: async (
        owner: unknown,
        data: { contact: unknown; callControlId: string },
      ) => {
        assert.deepEqual(owner, ctx);
        assert.deepEqual(data.contact, { connect: { id: contactId } });
        writes.push("call");
        storedCall = {
          ...ctx,
          id: randomUUID(),
          callControlId: data.callControlId,
        };
        return storedCall;
      },
    },
  }) as CallService;
  const event: TelephonyEvent = {
    type: "call.initiated",
    provider: "telnyx",
    providerEventType: "call.initiated",
    callControlId: "outbound-control",
    callSessionId: "outbound-session",
    callLegId: "outbound-leg",
    connectionId: "browser-connection",
    direction: "outbound",
    from: callerId,
    to: destination,
    occurredAt: new Date(),
    startedAt: new Date(),
    clientState: null,
    conversation: null,
    customHeaders: [
      {
        name: DIAL_AUTHORIZATION_HEADER,
        value: signDialAuthorization({ ...ctx, destination, callerId }),
      },
    ],
    payload: {},
  };
  return {
    service,
    event,
    ctx,
    destination,
    callerId,
    writes,
    refused,
    markerReads: () => markerReads,
    callerIdWrites: () => callerIdWrites,
    replays: () => replays,
    state,
    linked,
    linkAttempts: () => linkAttempts,
  };
}

it("an authorized outbound webhook creates its contact before the call, without a browser lookup", async () => {
  const s = setup();
  await s.service.handleTelephonyEvent(s.event);
  assert.deepEqual(s.writes, ["contact", "call"]);
  assert.equal(s.markerReads(), 1);
  assert.deepEqual(s.refused, []);
});

for (const kind of ["missing", "expired", "destination-mismatched"] as const) {
  it(`refuses an outbound leg with a ${kind} token before creating its contact or call`, async () => {
    const s = setup();
    const token =
      kind === "missing"
        ? null
        : signDialAuthorization(
            {
              ...s.ctx,
              destination:
                kind === "destination-mismatched"
                  ? "+12125550101"
                  : s.destination,
              callerId: s.callerId,
            },
            kind === "expired" ? { ttlMs: -60_000 } : {},
          );
    await s.service.handleTelephonyEvent({
      ...s.event,
      customHeaders: token
        ? [{ name: DIAL_AUTHORIZATION_HEADER, value: token }]
        : [],
    });
    assert.deepEqual(s.refused, [s.event.callControlId]);
    assert.deepEqual(s.writes, []);
    assert.equal(s.callerIdWrites(), 0);
    assert.equal(s.replays(), 0);
  });
}

it("replays the same initiated leg without another contact, caller-ID or call write", async () => {
  const s = setup();
  await s.service.handleTelephonyEvent(s.event);
  await s.service.handleTelephonyEvent(s.event);
  assert.deepEqual(s.writes, ["contact", "call"]);
  assert.equal(s.markerReads(), 2);
  assert.equal(s.callerIdWrites(), 1);
  assert.equal(
    s.replays(),
    2,
    "replay still recovers lifecycle events that arrived early",
  );
  assert.deepEqual(s.refused, []);
});

it("retries campaign linkage after a call committed without creating the contact or call again", async () => {
  const s = setup();
  s.event.clientState = Buffer.from(
    JSON.stringify({ callAttemptId: "attempt" }),
  ).toString("base64");
  s.state.failLink = true;
  await assert.rejects(
    s.service.handleTelephonyEvent(s.event),
    /link temporarily unavailable/,
  );
  assert.deepEqual(s.writes, ["contact", "call"]);
  s.state.failLink = false;
  await s.service.handleTelephonyEvent(s.event);
  assert.deepEqual(s.writes, ["contact", "call"]);
  assert.equal(s.linkAttempts(), 2);
  assert.equal(s.linked.length, 1);
  assert.equal(s.linked[0].attemptId, "attempt");
  assert.equal(s.callerIdWrites(), 1);
  assert.equal(s.replays(), 1);
});

it("does not replay campaign linkage into a different workspace", async () => {
  const s = setup();
  s.event.clientState = Buffer.from(
    JSON.stringify({ callAttemptId: "attempt" }),
  ).toString("base64");
  await s.service.handleTelephonyEvent(s.event);
  s.state.campaignOrg = randomUUID();
  await s.service.handleTelephonyEvent(s.event);
  assert.equal(s.linkAttempts(), 1);
  assert.deepEqual(s.writes, ["contact", "call"]);
});
