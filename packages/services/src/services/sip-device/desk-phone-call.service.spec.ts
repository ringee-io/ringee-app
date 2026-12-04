import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { ProviderDispatchDeferredError } from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import { LOW_BALANCE_MAX_CALL_SECONDS } from "../credit-policy";
import { DeskPhoneCallService } from "./desk-phone-call.service";

const DEVICE = {
  id: "device-1",
  userId: "user-1",
  organizationId: "org-1",
  status: "registered",
  deletedAt: null,
  allowOutbound: true,
  label: "Front desk",
  publicRef: "dp_1",
  callerId: "+12125550100",
  telnyxConnectionId: "conn-1",
};

/**
 * A desk phone dialing out: the device parks the call, and Ringee bridges it to
 * the PSTN once every gate passed. Everything around the bridge is a stand-in;
 * what is checked is what happens when the bridge itself cannot go out.
 */
function setup(
  bridge: () => Promise<void>,
  options: { balance?: number } = {},
) {
  const log: string[] = [];
  const blocked: Array<Record<string, unknown>> = [];
  const bridges: Array<Record<string, unknown>> = [];
  const service = new DeskPhoneCallService(
    { findByConnectionId: async () => DEVICE } as never,
    { markRegistered: async () => undefined } as never,
    {
      record: async (entry: Record<string, unknown>) => {
        blocked.push(entry);
      },
    } as never,
    {
      findByControlId: async () => null,
      createCall: async () => {
        log.push("call-row");
        return { id: "call-1" };
      },
    } as never,
    {
      findByPhoneNumber: async () => ({
        id: "num-1",
        organizationId: "org-1",
        userId: "user-1",
        deletedAt: null,
      }),
    } as never,
    { listOutboundCallerIds: async () => [{ id: "num-1" }] } as never,
    { getBalance: async () => options.balance ?? 10 } as never,
    {
      getCachedUserById: async () => ({ canCall: true, freeCallTrial: false }),
    } as never,
    { findOrCreateByPhone: async () => null } as never,
    { findOnDNC: async () => null } as never,
    {
      connectParkedCall: async (
        _leg: string,
        params: Record<string, unknown>,
      ) => {
        log.push("bridge");
        bridges.push(params);
        await bridge();
      },
      hangupCall: async (id: string) => {
        log.push(`hangup:${id}`);
      },
    } as never,
    {
      requestDial: async () => ({ allowed: true }),
      releasePending: async (_userId: string, lease: string) => {
        log.push(`release:${lease}`);
      },
      appliesTo: async () => false,
      bindToCall: async () => undefined,
    } as never,
    {} as never,
  );
  const dial = (clientState?: Record<string, unknown>) =>
    service.handleEvent({
      id: "event-1",
      event_type: "call.initiated",
      payload: {
        call_control_id: "leg-1",
        connection_id: "conn-1",
        direction: "outbound",
        to: "+18095551234",
        ...(clientState
          ? {
              client_state: Buffer.from(JSON.stringify(clientState)).toString(
                "base64",
              ),
            }
          : {}),
      },
    });
  return { dial, log, blocked, bridges };
}

describe("desk phone: a bridge the pacing layer would not send", () => {
  it("ends the parked leg, hands back the slot and records why, like any refused dial", async () => {
    const { dial, log, blocked } = setup(async () => {
      throw new ProviderDispatchDeferredError(
        "coordination_unavailable",
        1_000,
      );
    });

    await dial();

    assert.ok(log.includes("release:sip:device-1:leg-1"), "slot handed back");
    assert.ok(log.includes("hangup:leg-1"), "parked leg ended");
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].reason, "DISPATCH_DEFERRED");
    assert.equal(blocked[0].detail, "coordination_unavailable");
    assert.equal(blocked[0].providerCallId, "leg-1");
    assert.ok(!log.includes("call-row"), "no call is recorded as placed");
  });

  it("lets any other failure go up: the request may have left", async () => {
    const failure = new HttpException("Bad Gateway", 502);
    const { dial, log, blocked } = setup(async () => {
      throw failure;
    });

    await assert.rejects(dial(), (error: unknown) => error === failure);
    assert.deepEqual(blocked, []);
    assert.ok(!log.some((entry) => entry.startsWith("hangup:")));
  });

  it("records the call once the bridge went out", async () => {
    const { dial, log, blocked } = setup(async () => undefined);
    await dial();
    assert.deepEqual(blocked, []);
    assert.ok(log.includes("call-row"));
  });
});

describe("desk phone: the bridge Ringee sends", () => {
  it("labels the PSTN leg, sends one command per parked leg and keeps the desk-phone ceiling", async () => {
    const { dial, bridges } = setup(async () => undefined);
    await dial();

    assert.equal(bridges.length, 1);
    assert.equal(bridges[0].commandId, "desk-bridge-leg-1");
    assert.deepEqual(bridges[0].targetLegClientState, {
      sipDeviceId: "device-1",
      source: "sip_device",
      leg: "bridge",
    });
    const ceiling = apiConfiguration.DESK_PHONE_MAX_CALL_MINUTES;
    assert.equal(
      bridges[0].timeLimitSecs,
      ceiling && ceiling > 0 ? Math.floor(ceiling * 60) : undefined,
    );
  });

  it("caps the call at five minutes on a low balance, like every answered call (BILL-010)", async () => {
    const { dial, bridges } = setup(async () => undefined, { balance: 1.5 });
    await dial();
    assert.equal(bridges[0].timeLimitSecs, LOW_BALANCE_MAX_CALL_SECONDS);
  });

  /**
   * The transfer's own leg reports `call.initiated` on the device's
   * connection too. Taken for a new dial it was transferred again (Telnyx:
   * 422 "Call not answered yet") and, on a personal phone, it kept a dial
   * slot that refused the owner's next call.
   */
  it("leaves the PSTN leg it opened alone", async () => {
    const { dial, log, bridges } = setup(async () => undefined);
    await dial({
      sipDeviceId: "device-1",
      source: "sip_device",
      leg: "bridge",
    });
    assert.deepEqual(bridges, []);
    assert.deepEqual(log, []);
  });
});

/**
 * `call.cost` for one leg of a desk-phone call. The parked handset leg is the
 * row; the PSTN leg is found by the session it shares with the row.
 */
function costSetup(
  options: {
    own?: Record<string, unknown> | null;
    bySession?: Record<string, unknown> | null;
    debit?: () => Promise<void>;
  } = {},
) {
  const row = {
    id: "call-1",
    source: "sip_device",
    userId: "user-1",
    organizationId: "org-1",
    fromNumber: "+12125550100",
    callControlId: "leg-a",
  };
  const debits: Array<{ amount: number; key: string; source: string }> = [];
  const legs: Array<{ callId: string; leg: string; amount: number }> = [];
  const lookups: string[] = [];
  const service = new DeskPhoneCallService(
    {} as never,
    {} as never,
    {} as never,
    {
      findByControlId: async () =>
        options.own === undefined ? row : options.own,
      findDeskPhoneCallBySession: async (session: string, conn: string) => {
        lookups.push(`${session}@${conn}`);
        return options.bySession === undefined ? null : options.bySession;
      },
      recordLegCost: async (callId: string, leg: string, amount: number) => {
        legs.push({ callId, leg, amount });
        return true;
      },
    } as never,
    {} as never,
    { isVerifiedCallerId: async () => false } as never,
    {
      getBalance: async () => 10,
      consumeCredits: async (
        _ctx: unknown,
        amount: number,
        ref: { idempotencyKey: string; source: string },
      ) => {
        await options.debit?.();
        debits.push({ amount, key: ref.idempotencyKey, source: ref.source });
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const cost = (callControlId: string, parts: Array<[string, string]>) =>
    service.handleEvent({
      event_type: "call.cost",
      payload: {
        call_control_id: callControlId,
        call_session_id: "session-1",
        connection_id: "conn-1",
        total_cost: parts
          .reduce((sum, [, amount]) => sum + Number(amount), 0)
          .toFixed(4),
        cost_parts: parts.map(([call_part, amount]) => ({
          call_part,
          cost: amount,
        })),
      },
    });
  return { cost, debits, legs, lookups, row };
}

/** The stand-in caller ID is not a verified one, so no surcharge applies. */
const margin = () => apiConfiguration.CALL_PROFIT_MARGIN;

describe("desk phone: settling call.cost", () => {
  it("charges the handset's leg under the call's own key", async () => {
    const { cost, debits, legs } = costSetup();
    await cost("leg-a", [["sip-trunking", "0.005"]]);

    assert.equal(debits.length, 1);
    assert.equal(debits[0].key, "call-cost:call-1");
    assert.equal(debits[0].source, "telnyx.desk-phone.call.cost");
    assert.ok(Math.abs(debits[0].amount - 0.005 * margin()) < 1e-9);
    assert.deepEqual(
      legs.map((l) => l.leg),
      ["phone"],
    );
  });

  /**
   * Telnyx prices the PSTN leg the transfer opened on a cost event of its own:
   * the termination minute plus the Call Control fee. That leg holds no row.
   */
  it("charges the PSTN leg too, under its own key, found by the shared session", async () => {
    const { row } = costSetup();
    const { cost, debits, legs, lookups } = costSetup({
      own: null,
      bySession: row,
    });
    await cost("leg-b", [
      ["sip-trunking", "0.005"],
      ["call-control", "0.002"],
    ]);

    assert.deepEqual(lookups, ["session-1@conn-1"]);
    assert.equal(debits.length, 1);
    assert.equal(debits[0].key, "desk-phone-bridge-cost:call-1");
    assert.equal(debits[0].source, "telnyx.desk-phone.bridge.cost");
    assert.ok(Math.abs(debits[0].amount - 0.007 * margin()) < 1e-9);
    assert.deepEqual(
      legs.map((l) => l.leg),
      ["bridge"],
    );
  });

  it("bills nothing, and does not fail, for a leg of no desk-phone call", async () => {
    const { cost, debits, legs, lookups } = costSetup({ own: null });
    await cost("leg-x", [["sip-trunking", "0.005"]]);
    assert.deepEqual(lookups, ["session-1@conn-1"]);
    assert.deepEqual(debits, []);
    assert.deepEqual(legs, []);
  });

  it("never prices a leg that belongs to another kind of call", async () => {
    const { cost, debits, legs } = costSetup({
      own: { id: "call-9", source: "web", userId: "user-1" },
    });
    await cost("leg-a", [["sip-trunking", "0.005"]]);
    assert.deepEqual(debits, []);
    assert.deepEqual(legs, []);
  });

  it("does not record a leg whose debit failed, and lets the failure go up", async () => {
    const failure = new Error("database unavailable");
    const { cost, legs } = costSetup({
      debit: async () => {
        throw failure;
      },
    });
    await assert.rejects(
      cost("leg-a", [["sip-trunking", "0.005"]]),
      (error: unknown) => error === failure,
    );
    assert.deepEqual(legs, []);
  });

  it("records a free leg without a debit", async () => {
    const { cost, debits, legs } = costSetup();
    await cost("leg-a", [["sip-trunking", "0.0000"]]);
    assert.deepEqual(debits, []);
    assert.deepEqual(legs, [{ callId: "call-1", leg: "phone", amount: 0 }]);
  });
});
