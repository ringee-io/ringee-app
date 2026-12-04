import { Injectable, Logger, Optional } from "@nestjs/common";
import {
  Call,
  CallRepository,
  CallStatus,
  NumberPurchasedRepository,
  SipDeviceRepository,
  SipDeviceStatus,
  SipDeviceWithNumber,
  BlockedCallLogRepository,
  OutboundSource,
} from "@ringee/database";
import {
  OwnershipContext,
  ProviderDispatchDeferredError,
  ProviderDispatchService,
  TelnyxService,
  inDispatchScope,
  carrierInboundHeaderCorrelation,
  verifyCallCorrelation,
} from "@ringee/platform";
import { apiConfiguration } from "@ringee/configuration";
import { CreditService } from "../credit.service";
import { UserService } from "../user.service";
import { ContactService } from "../contact.service";
import { NumberPurchasedService } from "../number.purchased.service";
import { ComplianceService } from "../outbound/compliance.service";
import { ConcurrentCallGuardService } from "../security";
import { InboxTimelineService } from "../inbox/inbox.timeline.service";
import { SipDeviceService } from "./sip-device.service";
import { calculateCallCharge } from "../call-cost.util";
import {
  LOW_BALANCE_MAX_CALL_SECONDS,
  LOW_BALANCE_USD,
} from "../credit-policy";

/** The provider legs a desk-phone call is priced on (see `onCost`). */
type DeskPhoneCostLeg = "phone" | "bridge";

/**
 * One ledger key per leg (BILLING.md). The handset's leg settles under the key
 * every call uses; the PSTN leg has its own, so a call pays each leg once.
 */
const DESK_PHONE_COST_REF: Record<
  DeskPhoneCostLeg,
  (callId: string) => { idempotencyKey: string; source: string }
> = {
  phone: (callId) => ({
    idempotencyKey: `call-cost:${callId}`,
    source: "telnyx.desk-phone.call.cost",
  }),
  bridge: (callId) => ({
    idempotencyKey: `desk-phone-bridge-cost:${callId}`,
    source: "telnyx.desk-phone.bridge.cost",
  }),
};

type BlockReason =
  | "DEVICE_NOT_FOUND"
  | "DEVICE_DISABLED"
  | "OUTBOUND_DISABLED"
  | "USER_CALLING_DISABLED"
  | "INVALID_DESTINATION"
  | "NO_CALLER_ID"
  | "CALLER_ID_NOT_ALLOWED"
  | "DNC"
  | "CONCURRENT_CALL"
  | "INSUFFICIENT_CREDITS"
  /** Outbound capacity was short and the bridge was never sent. */
  | "DISPATCH_DEFERRED";

const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Handles Telnyx events delivered to the dedicated desk-phone webhook. Distinct
 * from CallService so desk-phone parking/validation can evolve (and be turned
 * off) independently of the WebRTC web/extension/mobile flow.
 *
 * Outbound flow (Park Outbound Calls): the phone dials → Telnyx parks the call
 * and posts `call.initiated` here → we validate device / caller-ID / DNC /
 * credit → on pass we bridge the parked leg to the PSTN, on fail we hang up and
 * write a BlockedCallLog. Lifecycle events (answered/hangup/cost) are recorded
 * the same way the main flow records them, with source = "sip_device".
 */
@Injectable()
export class DeskPhoneCallService {
  private readonly logger = new Logger(DeskPhoneCallService.name);

  constructor(
    private readonly sipDeviceRepo: SipDeviceRepository,
    private readonly sipDeviceService: SipDeviceService,
    private readonly blockedCallRepo: BlockedCallLogRepository,
    private readonly callRepository: CallRepository,
    private readonly numberRepo: NumberPurchasedRepository,
    private readonly numberPurchasedService: NumberPurchasedService,
    private readonly creditService: CreditService,
    private readonly userService: UserService,
    private readonly contactService: ContactService,
    private readonly complianceService: ComplianceService,
    private readonly telnyx: TelnyxService,
    private readonly concurrentCallGuard: ConcurrentCallGuardService,
    private readonly inboxTimeline: InboxTimelineService,
    @Optional() private readonly dispatch?: ProviderDispatchService,
  ) {}

  async handleEvent(event: {
    id?: string;
    event_type: string;
    payload?: any;
  }): Promise<void> {
    const { event_type, payload } = event;
    const callControlId = payload?.call_control_id;
    if (!callControlId) {
      this.logger.warn(
        `Desk-phone event ${event_type} without call_control_id`,
      );
      return;
    }

    switch (event_type) {
      case "call.initiated":
        return this.onInitiated(event);
      case "call.answered":
        await this.callRepository
          .updateStatus(callControlId, CallStatus.answered)
          .catch(() => undefined);
        return;
      case "call.hangup": {
        const ended = await this.callRepository
          .completeCall(
            callControlId,
            payload.start_time ?? new Date().toISOString(),
            payload.end_time ?? new Date().toISOString(),
          )
          .catch(() => null);
        // Desk-phone legs are parked on their own webhook, so the main call
        // webhook never runs for them — free the single call slot here or the
        // handset keeps the user "busy" until the lease TTL expires.
        if (ended?.userId) {
          await this.concurrentCallGuard
            .release(ended.userId, callControlId)
            .catch(() => undefined);
        }
        // Like every other call, it goes on the caller's conversation — so a
        // call to the phone's own number that nobody picked up reaches Today's
        // queue and its owner's inbox (CALL-015).
        if (ended) {
          void this.inboxTimeline
            .recordEndedCall(ended)
            .catch((err: Error) =>
              this.logger.warn(
                `Inbox recordEndedCall failed for desk-phone call ${ended.id}: ${err.message}`,
              ),
            );
        }
        return;
      }
      case "call.cost":
        return this.onCost(callControlId, payload);
      default:
        // Other lifecycle events are not material to V1 desk phones.
        return;
    }
  }

  // ───────────────────────────────────────────────────────────────────────

  private async onInitiated(event: {
    id?: string;
    payload?: any;
  }): Promise<void> {
    const payload = event.payload ?? {};
    const callControlId = payload.call_control_id as string;
    const connectionId = payload.connection_id as string | undefined;

    // The bridge leg we create by transferring the parked call also fires
    // call.initiated on this same connection. It carries our client_state, so
    // skip it — otherwise we'd validate and dial again in an endless loop.
    if (this.isRingeeOriginatedLeg(payload.client_state)) return;

    // Idempotency: if we already created a Call for this leg, skip.
    const existing = await this.callRepository.findByControlId(callControlId);
    if (existing) return;

    const device = connectionId
      ? await this.sipDeviceRepo.findByConnectionId(connectionId)
      : null;

    if (!device) {
      this.logger.warn(
        `Desk-phone call on unknown connection ${connectionId} — hanging up`,
      );
      await this.telnyx.hangupCall(callControlId).catch(() => undefined);
      await this.blockedCallRepo.record({
        source: "sip_device",
        reason: "DEVICE_NOT_FOUND",
        fromNumber: payload.from ?? null,
        toNumber: payload.to ?? null,
        telnyxConnectionId: connectionId ?? null,
        providerEventId: event.id ?? null,
        providerCallId: callControlId,
      });
      return;
    }

    // Observing any call on the connection proves the phone is registered.
    void this.sipDeviceService.markRegistered(device.id);

    const direction = (payload.direction as string | undefined) ?? "outbound";
    if (direction === "inbound" || direction === "incoming") {
      if (await this.isCarrierInboundLeg(device, payload)) return;
      return this.recordInbound(device, payload);
    }
    return this.handleOutbound(device, payload, event.id ?? null);
  }

  /**
   * The phone's side of a call an external carrier delivered, which Ringee
   * transferred here. That call is already recorded — from the caller, to the
   * external number — so recording this leg would list it twice.
   */
  private async isCarrierInboundLeg(
    device: SipDeviceWithNumber,
    payload: any,
  ): Promise<boolean> {
    const token = carrierInboundHeaderCorrelation(payload.custom_headers);
    const callId = token ? verifyCallCorrelation(token) : null;
    const call = callId
      ? await this.callRepository.findById(callId)
      : payload.call_session_id
        ? // The header did not reach this connection: same call session.
          await this.callRepository.findOneBySessionId(payload.call_session_id)
        : null;
    return !!call?.externalSipEndpointId && call.sipDeviceId === device.id;
  }

  /**
   * Inbound call to the device's number. Telnyx already rings the registered
   * phone; we only record it in history (source = sip_device). We never try to
   * deliver it to Ringee Web/Extension/Mobile — that's the whole point of
   * desk-phone-only inbound.
   */
  private async recordInbound(
    device: SipDeviceWithNumber,
    payload: any,
  ): Promise<void> {
    const ctx = this.ownerCtx(device);
    const contact = await this.contactService
      .findByPhone(ctx, payload.from)
      .catch(() => null);

    await this.callRepository
      .createCall(ctx, {
        contact: contact ? { connect: { id: contact.id } } : undefined,
        fromNumber: payload.from,
        toNumber: payload.to,
        connectionId: device.telnyxConnectionId,
        callControlId: payload.call_control_id,
        direction: "inbound",
        callSessionId: payload.call_session_id,
        callLegId: payload.call_leg_id,
        status: CallStatus.ringing,
        startedAt: payload.start_time,
        source: "sip_device",
        sipDevice: { connect: { id: device.id } },
      })
      .catch((err) =>
        this.logger.warn(
          `Failed to record inbound desk-phone call: ${err.message}`,
        ),
      );
  }

  /**
   * Parked outbound call: run the full validation pipeline, then either bridge
   * the call to the PSTN destination or hang up + log the block.
   */
  private async handleOutbound(
    device: SipDeviceWithNumber,
    payload: any,
    eventId: string | null,
  ): Promise<void> {
    const callControlId = payload.call_control_id as string;
    const ctx = this.ownerCtx(device);
    // The one-call slot is reserved for THIS leg, not the handset: a lease is
    // replaced only by its own device's next request, and a multi-line phone
    // dialing again before the first leg is bound would otherwise take the
    // slot from its own first call.
    const leaseDevice = `sip:${device.id}:${callControlId}`;

    const block = async (reason: BlockReason, detail?: string) => {
      this.logger.warn(
        `Desk-phone outbound blocked (${reason}) device=${device.publicRef}: ${detail ?? ""}`,
      );
      // A refusal that lands AFTER the one-call slot was reserved has to hand
      // it back — a handset that was lifted and never connected must not keep
      // its owner busy until the lease expires. No-op when the slot is held by
      // something else (which is the case for CONCURRENT_CALL itself) or when
      // it is already bound to a real leg.
      await this.concurrentCallGuard.releasePending(device.userId, leaseDevice);
      await this.telnyx.hangupCall(callControlId).catch(() => undefined);
      await this.blockedCallRepo.record({
        organizationId: device.organizationId,
        userId: device.userId,
        sipDeviceId: device.id,
        source: "sip_device",
        fromNumber: device.callerId,
        toNumber: payload.to ?? null,
        callerId: device.callerId,
        reason,
        detail: detail ?? null,
        telnyxConnectionId: device.telnyxConnectionId,
        providerEventId: eventId,
        providerCallId: callControlId,
      });
    };

    // 1) Device state.
    if (device.status === SipDeviceStatus.disabled || device.deletedAt) {
      return block("DEVICE_DISABLED");
    }
    if (!device.allowOutbound) {
      return block("OUTBOUND_DISABLED");
    }

    const user = await this.userService
      .getCachedUserById(device.userId)
      .catch(() => null);
    if (user?.canCall === false) {
      return block("USER_CALLING_DISABLED");
    }

    // One call at a time per user, across every device. Lifting the handset
    // while a browser call is up is exactly the case this rule forbids.
    const decision = await this.concurrentCallGuard.requestDial(device.userId, {
      deviceId: leaseDevice,
      deviceLabel: device.label ?? "a desk phone",
      source: "sip_device",
      organizationId: ctx.organizationId,
    });
    if (!decision.allowed) {
      return block("CONCURRENT_CALL", decision.message);
    }

    // 2) Destination normalization.
    const destination = this.normalizeE164(payload.to);
    if (!destination) {
      return block("INVALID_DESTINATION", `to=${payload.to}`);
    }

    // 3) Caller ID — forced to the device's assigned number, validated owned.
    const callerId = device.callerId;
    if (!callerId) {
      return block("NO_CALLER_ID", "device has no caller ID assigned");
    }
    const callerNumber = await this.numberRepo
      .findByPhoneNumber(callerId)
      .catch(() => null);
    const callerOwned = callerNumber
      ? ctx.organizationId
        ? callerNumber.organizationId === ctx.organizationId
        : callerNumber.userId === ctx.userId && !callerNumber.organizationId
      : false;
    if (!callerNumber || callerNumber.deletedAt || !callerOwned) {
      return block(
        "CALLER_ID_NOT_ALLOWED",
        `caller ID ${callerId} not owned by workspace`,
      );
    }
    // Owned is not enough: the same eligibility every other surface applies —
    // usable status, and the number's own surface and member allow-lists.
    const eligible = await this.numberPurchasedService
      .listOutboundCallerIds(ctx, {
        source: OutboundSource.sip_device,
        userId: device.userId,
      })
      .catch(() => []);
    if (!eligible.some((n) => n.id === callerNumber.id)) {
      return block(
        "CALLER_ID_NOT_ALLOWED",
        `caller ID ${callerId} is not enabled for this desk phone`,
      );
    }

    // 4) DNC — blocking.
    const dnc = await this.complianceService
      .findOnDNC(ctx, destination)
      .catch(() => null);
    if (dnc) {
      return block("DNC", dnc.reason ?? "destination on DNC list");
    }

    // 5) Credit — balance gate (real cost settled on call.cost).
    const balance = user?.freeCallTrial
      ? null
      : await this.creditService.getBalance(ctx).catch(() => 0);
    if (balance !== null && balance <= 0) {
      return block("INSUFFICIENT_CREDITS");
    }

    // 6) Everything passed → bridge the parked leg to the PSTN. A hard
    //    per-call time limit caps runaway spend on an unattended desk phone
    //    (Telnyx auto-ends the call); the real cost is still settled on
    //    call.cost. A device-level dailySpendLimit can override the default.
    const bridgeCommand = `desk-bridge-${callControlId}`;
    try {
      await inDispatchScope(
        this.dispatch,
        { source: "desk_phone_bridge", idempotencyRef: bridgeCommand },
        () =>
          this.telnyx.connectParkedCall(callControlId, {
            to: destination,
            from: callerId,
            // A redelivered `call.initiated` must not bridge the leg twice.
            commandId: bridgeCommand,
            clientState: { sipDeviceId: device.id, source: "sip_device" },
            // The PSTN leg reports this on its own `call.initiated`, which is
            // how `isRingeeOriginatedLeg` keeps it from being dialed again.
            targetLegClientState: {
              sipDeviceId: device.id,
              source: "sip_device",
              leg: "bridge",
            },
            timeLimitSecs: this.bridgeTimeLimitSecs(balance),
          }),
      );
    } catch (error) {
      // Capacity was short (or coordination down) and the pacing layer proves
      // the bridge was never sent: the parked leg is ended like any refused
      // dial, its slot handed back and the reason logged. Anything else — a
      // failure after the request may have left — is not a refusal and goes
      // up as it did.
      if (error instanceof ProviderDispatchDeferredError)
        return block("DISPATCH_DEFERRED", error.reason);
      throw error;
    }

    // 7) Record the call in history (source = Desk Phone).
    const contact = await this.contactService
      .findOrCreateByPhone(ctx, destination)
      .catch(() => null);

    await this.callRepository
      .createCall(ctx, {
        contact: contact ? { connect: { id: contact.id } } : undefined,
        fromNumber: callerId,
        toNumber: destination,
        connectionId: device.telnyxConnectionId,
        callControlId,
        direction: "outbound",
        callSessionId: payload.call_session_id,
        callLegId: payload.call_leg_id,
        status: CallStatus.ringing,
        startedAt: payload.start_time,
        source: "sip_device",
        sipDevice: { connect: { id: device.id } },
        callerId: { connect: { id: callerNumber.id } },
      })
      .catch((err) =>
        this.logger.error(
          `Failed to record desk-phone outbound call: ${err.message}`,
        ),
      );

    // Bind the reservation to this leg. Desk phones are parked on their own
    // webhook, so `CallService`'s `call.initiated` backstop — which binds every
    // other surface — never sees them. Unbound, the reservation would expire
    // mid-call after PENDING_LEASE_TTL_SECONDS (letting a second device in on a
    // long call) and the hangup below could not identify which leg it frees.
    // An organization desk phone holds no reservation (CALL-001).
    if (
      await this.concurrentCallGuard.appliesTo(ctx.userId, ctx.organizationId)
    ) {
      await this.concurrentCallGuard.bindToCall(device.userId, callControlId);
    }
  }

  /**
   * Settle what the provider charged for one leg of a desk-phone call.
   *
   * An outbound desk-phone call is two legs of one call session, and Telnyx
   * prices each on its own `call.cost` (checked against its CDRs, 2026-12-04):
   * the handset's parked leg — the row's own control id — carries a trunking
   * minute; the PSTN leg the transfer opened carries the termination minute
   * and the Call Control fee. Each leg settles once, under its own ledger key,
   * and the row keeps both (`totalCost` is their sum). An inbound desk-phone
   * call is a single leg.
   *
   * Pricing is `CallService`'s: the same margins and caller-ID surcharge, and
   * every leg is charged. A failed debit is thrown, never recorded as settled,
   * so the controller hands it back to the provider to be redelivered.
   */
  private async onCost(callControlId: string, payload: any): Promise<void> {
    const settlement = await this.resolveCostLeg(callControlId, payload);
    if (!settlement) {
      const amount = Number(payload?.total_cost ?? 0);
      if (amount > 0) {
        this.logger.warn(
          `Desk-phone call.cost for ${callControlId} ($${amount}) matches no desk-phone call; not billed`,
        );
      }
      return;
    }
    const { call, leg } = settlement;
    const ctx: OwnershipContext = {
      userId: call.userId!,
      organizationId: call.organizationId,
    };

    const surcharge = apiConfiguration.CALLER_ID_PROFIT_MARGIN_SURCHARGE;
    const usedCallerId =
      surcharge > 0
        ? await this.numberPurchasedService
            .isVerifiedCallerId(ctx, call.fromNumber)
            .catch(() => false)
        : false;
    const callMargin =
      apiConfiguration.CALL_PROFIT_MARGIN + (usedCallerId ? surcharge : 0);
    const recordingMargin = apiConfiguration.CALL_RECORDING_PROFIT_MARGIN;
    const breakdown = calculateCallCharge({
      costParts: payload.cost_parts,
      totalCost: payload.total_cost,
      callProfitMultiplier: callMargin,
      recordingProfitMultiplier: recordingMargin,
    });
    const amount = breakdown.computedTotalCost;
    const balanceBefore = await this.creditService
      .getBalance(ctx)
      .catch(() => null);

    if (amount > 0) {
      await this.creditService.consumeCredits(
        ctx,
        amount,
        DESK_PHONE_COST_REF[leg](call.id),
      );
    }
    await this.callRepository.recordLegCost(
      call.id,
      leg,
      amount,
      {
        ...payload,
        ringeeCostBreakdown: {
          ...breakdown,
          callProfitMultiplier: callMargin,
          recordingProfitMultiplier: recordingMargin,
        },
        ringeeComputedTotalCost: amount,
        ringeeBalanceBefore: balanceBefore,
      },
      // Phone legs settled before costs were kept per leg.
      "phone",
    );
  }

  /**
   * Which desk-phone call, and which of its legs, a `call.cost` prices: the
   * row's own leg by control id, or the PSTN leg by the call session it
   * shares with the row on the same connection. `null` for a leg that is not
   * a desk-phone call of its own (a carrier call's handset leg).
   */
  private async resolveCostLeg(
    callControlId: string,
    payload: any,
  ): Promise<{ call: Call; leg: DeskPhoneCostLeg } | null> {
    const own = await this.callRepository.findByControlId(callControlId);
    if (own) {
      return own.source === "sip_device" && own.userId
        ? { call: own, leg: "phone" }
        : null;
    }
    const sessionId = payload?.call_session_id;
    const connectionId = payload?.connection_id;
    if (typeof sessionId !== "string" || typeof connectionId !== "string")
      return null;
    const call = await this.callRepository.findDeskPhoneCallBySession(
      sessionId,
      connectionId,
    );
    return call?.userId ? { call, leg: "bridge" } : null;
  }

  /**
   * How long Telnyx lets the bridged call run. Always the desk-phone ceiling;
   * at a low balance, the same five minutes every other answered outbound call
   * gets (BILL-010). Telnyx counts it from the answer. A free-trial caller is
   * not capped, as on every other surface.
   */
  private bridgeTimeLimitSecs(balance: number | null): number | undefined {
    const maxMinutes = apiConfiguration.DESK_PHONE_MAX_CALL_MINUTES;
    const ceiling =
      maxMinutes && maxMinutes > 0 ? Math.floor(maxMinutes * 60) : undefined;
    if (balance === null || balance > LOW_BALANCE_USD) return ceiling;
    return Math.min(ceiling ?? Infinity, LOW_BALANCE_MAX_CALL_SECONDS);
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private ownerCtx(device: SipDeviceWithNumber): OwnershipContext {
    return { userId: device.userId, organizationId: device.organizationId };
  }

  /** True for a leg Ringee itself dialed (the park→bridge transfer leg). */
  private isRingeeOriginatedLeg(clientState?: string): boolean {
    if (!clientState) return false;
    try {
      const decoded = JSON.parse(
        Buffer.from(clientState, "base64").toString("utf-8"),
      );
      return decoded?.source === "sip_device";
    } catch {
      return false;
    }
  }

  private normalizeE164(raw?: string): string | null {
    if (!raw) return null;
    const cleaned = String(raw).replace(/[^\d+]/g, "");
    const withPlus = cleaned.startsWith("+") ? cleaned : `+${cleaned}`;
    return E164.test(withPlus) ? withPlus : null;
  }
}
