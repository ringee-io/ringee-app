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

it("an authorized outbound webhook creates its contact before the call, without a browser lookup", async () => {
  const ctx = { userId: randomUUID(), organizationId: randomUUID() };
  const contactId = randomUUID();
  const destination = "+12125550100";
  const callerId = "+12125550199";
  const writes: string[] = [];
  const service = Object.assign(Object.create(CallService.prototype), {
    logger: { log() {}, debug() {}, warn() {} },
    inboundRing: { handleControlledEvent: async () => false },
    handleDeskPhoneInboundLeg: async () => false,
    handleCarrierOutboundLeg: async () => false,
    handleVoicemailDropEvent: async () => false,
    voiceAgentResults: { handleTelephonyEvent: async () => false },
    ensureCallAffordable: async () => true,
    ensureNoConcurrentCall: async () => true,
    replayParkedCallEvents: async () => {},
    contactService: {
      findOrCreateByPhone: async (owner: unknown, phone: string) => {
        assert.deepEqual(owner, ctx);
        assert.equal(phone, destination);
        writes.push("contact");
        return { id: contactId };
      },
    },
    callerIdRotationService: { registerOutboundCall: async () => null },
    inboxTimelineService: { ensureThreadForCall: async () => {} },
    callRepository: {
      createCall: async (owner: unknown, data: { contact: unknown }) => {
        assert.deepEqual(owner, ctx);
        assert.deepEqual(data.contact, { connect: { id: contactId } });
        writes.push("call");
        return { id: randomUUID() };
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
  await service.handleTelephonyEvent(event);
  assert.deepEqual(writes, ["contact", "call"]);
});
