import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Optional,
} from "@nestjs/common";
import {
  AgentSessionStatus,
  CallAttemptStatus,
  CampaignRepository,
  NumberPurchasedRepository,
  type CampaignDialScheduleSnapshot,
  type Campaign,
} from "@ringee/database";
import {
  dialableE164,
  ProviderDispatchService,
  TelephonyService,
  type OwnershipContext,
} from "@ringee/platform";
import {
  LeadQueueService,
  MAX_CAMPAIGN_TIMEZONE_RESOLUTIONS_PER_TICK,
  type LeadTimezoneResolutionBudget,
} from "./lead-queue.service";
import {
  AgentSessionService,
  DIAL_DISPATCH_TIMEOUT_MS,
} from "./agent-session.service";
import {
  CallAttemptService,
  campaignDialDeviceId,
  type UndialedOutcome,
} from "./call-attempt.service";
import {
  ComplianceService,
  evaluateLeadCallingWindow,
  type CampaignCallingWindow,
} from "./compliance.service";
import { SSEBridgeService } from "./sse-bridge.service";
import { DispositionService } from "./disposition.service";
import {
  CallerIdRotationService,
  RotationReason,
  type RotationReasonValue,
} from "../caller-id-rotation/caller-id-rotation.service";
import { ConcurrentCallGuardService } from "../security";
import { UserService } from "../user.service";
import { CreditService } from "../credit.service";
import { CallService } from "../call.service";

const DIALER_POLL_INTERVAL_MS = 500;

/**
 * On shutdown, how long the tick in flight may keep running after polling
 * stops. A tick cut off half-way leaves its claim for the stalled-dial sweep.
 */
const SHUTDOWN_TICK_GRACE_MS = 10_000;

/**
 * After a dial is refused and the agent is returned to `ready`, the poller
 * leaves that agent alone this long. The condition that refused them is almost
 * always still true on the next tick, 500ms later, and each spin used to lock a
 * lead, create an attempt and raise the same alert again.
 */
const REFUSED_DIAL_COOLDOWN_MS = 5_000;

/**
 * A lead that cannot be dialed for want of a caller ID goes back behind the
 * rest of the queue for this long. Released as it was, it is the very lead the
 * next tick picks again.
 */
const UNDIALABLE_LEAD_DEFER_MS = 15 * 60_000;

/**
 * A lead whose number turns out to be on the Do Not Call list once it is read
 * as it will be dialed. It is never dialed, so it only has to stop coming back.
 */
const DNC_LEAD_DEFER_MS = 24 * 60 * 60_000;

/**
 * How long the agent waits after a lead was skipped for its own number. Nothing
 * about the agent or the workspace is wrong, so the next lead goes out almost at
 * once instead of after the full refusal cooldown.
 */
const SKIPPED_LEAD_COOLDOWN_MS = 1_000;

/**
 * How long a dial the browser was told to place may go without the provider
 * reporting its leg. Generous on purpose — a first call can wait on the
 * microphone permission prompt — because it only has to catch a dial that is
 * never going to happen: an event lost while the browser was reconnecting, a
 * tab that died mid-dial, a client that could not report its own failure.
 */
const STALLED_DIAL_MS = DIAL_DISPATCH_TIMEOUT_MS;
const STALLED_DIAL_SWEEP_EVERY_MS = 10_000;
const CLOSED_WINDOW_LOOKUP_MS = 5_000;
const WAITING_REFRESH_MS = 15_000;

/** What the agent is told when their browser could not place the call. */
const ABANDONED_DIAL_MESSAGES: Record<string, string> = {
  line_not_connected:
    "Your phone line isn't connected, so the call wasn't placed. Dialing is paused — resume once the line is back.",
  already_on_call:
    "A call is still up in this tab, so the next lead wasn't dialed. Dialing is paused.",
  microphone_unavailable:
    "The microphone isn't available, so the call wasn't placed. Allow microphone access, then resume.",
  cancelled:
    "The call was cancelled before it connected. Dialing is paused — resume when you're ready.",
  dial_failed:
    "The call couldn't be placed. Dialing is paused — resume to try again.",
};

type RefusalReason =
  | "CALLING_DISABLED"
  | "NO_CREDIT"
  | "CONCURRENT_CALL"
  | "NO_CALLER_ID"
  | "NO_CONFIGURED_CALLER_IDS"
  | "NO_ELIGIBLE_CALLER_IDS"
  | "CALLER_ID_UNAVAILABLE"
  | "CARRIER_UNAVAILABLE"
  | "INVALID_DESTINATION"
  | "ON_DNC"
  | "DISPATCH_PACED";

interface DialRefusal {
  reason: RefusalReason;
  message: string;
  /** Where the agent goes. */
  to: UndialedOutcome;
  /** The lead itself is what cannot be dialed — push it back in the queue. */
  deferLead?: boolean;
  /** How long it stays out of the queue; {@link UNDIALABLE_LEAD_DEFER_MS} if unset. */
  deferMs?: number;
  /**
   * Only this lead is the problem (its number), so the agent is not: they move
   * straight on to the next lead and are told it was skipped, not that dialing
   * failed.
   */
  leadOnly?: boolean;
  /**
   * Nothing is wrong with the dial, it only has to wait its turn on the shared
   * outbound clock (CPS-002): no blocked-call record and nothing for the agent
   * to read, just the hand-back and a cooldown that matches the retry hint.
   */
  quiet?: boolean;
  cooldownMs?: number;
}

/**
 * Where an approved dial goes out from: a Ringee caller ID, or the number on
 * the workspace's own carrier the campaign names.
 */
type DialFrom = { callerIdNumber: string } | { externalNumberId: string };

type DialGate =
  | {
      allowed: true;
      from: DialFrom;
      /** The lead's number as it is dialed (see {@link dialDestination}). */
      destination: string;
    }
  | { allowed: false; refusal: DialRefusal };

/** A dial the server sends on through the workspace's own carrier. */
interface CarrierRoute {
  destinationUri: string;
  callToken: string;
}

interface DialerCampaign extends CampaignCallingWindow {
  qualificationSettings?: Campaign["qualificationSettings"];
  id: string;
  organizationId: string | null;
  callerIdId: string | null;
  numberPurchasedId: string | null;
  externalNumberId?: string | null;
  rotationNumberIds?: string[] | null;
  maxAttempts: number;
  dialerMode: string;
}

interface DialerAgent {
  id: string;
  userId: string;
  organizationId: string;
  startedAt: Date;
  reservedAt: Date | null;
}

interface DialerLead {
  id: string;
  attempts: number;
  priority: number;
  lockedAt: Date | null;
  metadata?: unknown;
  contact: { phoneNumber: string };
}

/**
 * The number a lead is dialed on: its E.164 form when the stored value says
 * which country it is in (`14155552671` and `+1 (415) 555-2671` are both
 * `+14155552671`), else the stored value unchanged, judged by the gates as it
 * always was. Imports keep numbers as written, and US lists often drop the `+`:
 * every such lead used to be refused as having no calling plan.
 */
function dialDestination(lead: DialerLead): string {
  return dialableE164(lead.contact.phoneNumber) ?? lead.contact.phoneNumber;
}

/** Copy for a caller-ID refusal, and whether it is the lead's fault. */
function callerIdRefusal(reason: RotationReasonValue): DialRefusal {
  switch (reason) {
    case RotationReason.NO_CONFIGURED_CALLER_IDS:
      return {
        reason: "NO_CONFIGURED_CALLER_IDS",
        message:
          "No caller IDs are configured for rotation. Add an outbound number to this campaign's pool, then resume.",
        to: AgentSessionStatus.paused,
      };
    case RotationReason.NO_ELIGIBLE_CALLER_IDS:
      return {
        reason: "NO_ELIGIBLE_CALLER_IDS",
        message:
          "No eligible outbound caller IDs are available in this campaign's rotation pool. Ask an admin to check number status, verification and outbound access, then resume.",
        to: AgentSessionStatus.paused,
      };
    case RotationReason.UNPARSEABLE:
      return {
        reason: "INVALID_DESTINATION",
        message:
          "Skipped a lead whose phone number isn't a complete international number. An admin can correct it with + and the country code; it stays in the queue.",
        to: AgentSessionStatus.ready,
        deferLead: true,
        leadOnly: true,
      };
    case RotationReason.ALL_OVER_CAP:
      return {
        reason: "NO_CALLER_ID",
        message:
          "Every caller ID for this destination reached today's cap. The lead was moved back in the queue.",
        to: AgentSessionStatus.ready,
        deferLead: true,
      };
    case RotationReason.DISABLED:
      // Rotation is off and the campaign's number is not one this agent may
      // present. Nothing about the next lead changes that.
      return {
        reason: "NO_CALLER_ID",
        message:
          "No caller ID is available to you for this campaign. Ask an admin to assign you a number, then resume.",
        to: AgentSessionStatus.paused,
      };
    default:
      return {
        reason: "NO_CALLER_ID",
        message:
          "Skipped a lead in a country this campaign has no caller ID for. An admin can add a number for that country; the lead stays in the queue.",
        to: AgentSessionStatus.ready,
        deferLead: true,
        leadOnly: true,
      };
  }
}

const NO_CREDIT_MESSAGE =
  "Your workspace is out of credit. Dialing is paused — top up, then resume.";

/**
 * Copy for an external carrier pre-dial that was refused. The pre-flight keeps
 * provider and PBX detail out of its errors; so does this.
 */
function carrierRefusal(err: unknown): DialRefusal {
  const status = err instanceof HttpException ? err.getStatus() : 0;
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return {
        reason: "INVALID_DESTINATION",
        message:
          "Skipped a lead whose phone number can't be dialed through the external carrier. It stays in the queue.",
        to: AgentSessionStatus.ready,
        deferLead: true,
        leadOnly: true,
      };
    case HttpStatus.PAYMENT_REQUIRED:
      return {
        reason: "NO_CREDIT",
        message: NO_CREDIT_MESSAGE,
        to: AgentSessionStatus.paused,
      };
    case HttpStatus.FORBIDDEN:
      return {
        reason: "CARRIER_UNAVAILABLE",
        message:
          "You can't call from this campaign's external carrier number. Dialing is paused.",
        to: AgentSessionStatus.paused,
      };
    case HttpStatus.NOT_FOUND:
    case HttpStatus.CONFLICT:
    case HttpStatus.BAD_GATEWAY:
      // Nothing about the next lead changes a carrier that is not registered
      // or reachable — retrying every few seconds would only hammer it.
      return {
        reason: "CARRIER_UNAVAILABLE",
        message:
          "This campaign's external carrier isn't available: check that its extension is registered and synchronized. Dialing is paused — resume once it's back.",
        to: AgentSessionStatus.paused,
      };
    default:
      return {
        reason: "CALLER_ID_UNAVAILABLE",
        message: "The call couldn't be prepared right now. Retrying shortly.",
        to: AgentSessionStatus.ready,
      };
  }
}

@Injectable()
export class DialerOrchestrationService implements OnModuleDestroy {
  private readonly logger = new Logger(DialerOrchestrationService.name);
  private pollingTimer: NodeJS.Timeout | null = null;
  private lastWindowLog: number | null = null;
  private tickInFlight: Promise<void> | null = null;
  private lastStalledDialSweepAt = 0;
  /** Agent session id → epoch ms until which the poller skips that agent. */
  private readonly cooldownUntil = new Map<string, number>();
  private readonly waitingReasons = new Map<
    string,
    { value: string; seenAt: number; emittedAt: number }
  >();
  private readonly closedWindowLookups = new Map<string, number>();

  constructor(
    private readonly campaignRepo: CampaignRepository,
    private readonly numberPurchasedRepo: NumberPurchasedRepository,
    private readonly leadQueueService: LeadQueueService,
    private readonly agentSessionService: AgentSessionService,
    private readonly callAttemptService: CallAttemptService,
    private readonly complianceService: ComplianceService,
    private readonly telephonyService: TelephonyService,
    private readonly sseBridge: SSEBridgeService,
    private readonly dispositionService: DispositionService,
    private readonly callerIdRotationService: CallerIdRotationService,
    private readonly concurrentCallGuard: ConcurrentCallGuardService,
    private readonly userService: UserService,
    private readonly creditService: CreditService,
    private readonly callService: CallService,
    @Optional() private readonly dispatch?: ProviderDispatchService,
  ) {}

  /**
   * Stop scheduling ticks, then let the one in flight finish (bounded), so a
   * deploy does not cut a tick off between claiming a lead and telling the
   * agent. Runs on SIGTERM because the API enables Nest's shutdown hooks.
   */
  async onModuleDestroy(): Promise<void> {
    this.stopPolling();
    const inFlight = this.tickInFlight;
    if (!inFlight) return;
    let timer: NodeJS.Timeout | undefined;
    const grace = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SHUTDOWN_TICK_GRACE_MS);
      timer.unref();
    });
    await Promise.race([inFlight, grace]);
    clearTimeout(timer);
  }

  /**
   * Start the dialer poll loop.
   *
   * Started explicitly from the backend's bootstrap
   * (AppModule.onApplicationBootstrap) and NOT from onModuleInit, so the worker
   * process (which also imports ServicesModule) never polls. Each API instance
   * runs its own loop: the atomic claim in {@link assignLeadToAgent} keeps them
   * from dialing an agent twice, and {@link SSEBridgeService} relays the events
   * over Redis to whichever instance holds the agent's stream.
   */
  startPolling(): void {
    if (this.pollingTimer) return;
    this.pollingTimer = setInterval(
      () => void this.runTick(),
      DIALER_POLL_INTERVAL_MS,
    );
    this.logger.log("Dialer orchestration polling started");
  }

  stopPolling(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
      this.logger.log("Dialer orchestration polling stopped");
    }
  }

  /**
   * One poll, never two at once.
   *
   * A tick routinely outlasts the 500ms interval — a liveness check against
   * the provider alone can take that long — and overlapping ticks both read
   * the same agent as `ready`. Each then locked a different lead and told the
   * browser to dial it: two legs at once, and the one-call-at-a-time backstop
   * hung one up the moment it rang. The atomic claim in
   * {@link assignLeadToAgent} is what holds that across API instances; this
   * guard is what stops one instance from racing itself.
   */
  private async runTick(): Promise<void> {
    if (this.tickInFlight) return;
    this.tickInFlight = this.tick()
      .catch((err) => this.logger.error("Dialer tick error", err))
      .finally(() => {
        this.tickInFlight = null;
      });
    await this.tickInFlight;
  }

  /**
   * Main dialer tick. For each active campaign, check for ready agents
   * and assign them the next eligible lead.
   */
  async tick(): Promise<void> {
    const activeCampaigns = await this.campaignRepo.findActiveForDialer();

    for (const campaign of activeCampaigns) {
      try {
        await this.processCampaign(campaign);
      } catch (err) {
        this.logger.error(`Error processing campaign ${campaign.id}:`, err);
      }
    }

    await this.sweepStalledDials().catch((err) =>
      this.logger.error("Stalled dial sweep failed", err),
    );
  }

  /**
   * Process a single campaign: find ready agents, assign leads, initiate calls.
   */
  async processCampaign(campaign: DialerCampaign): Promise<void> {
    if (!campaign.organizationId) return;
    if (campaign.qualificationSettings) return;

    // Check calling window — log but don't silently skip
    if (
      !campaign.respectLeadTimezone &&
      !this.complianceService.isWithinCallingWindow({
        timezone: campaign.timezone,
        workStartMin: campaign.workStartMin,
        workEndMin: campaign.workEndMin,
        workDays: campaign.workDays,
      })
    ) {
      const now = Date.now();
      const lastLookup = this.closedWindowLookups.get(campaign.id);
      if (
        lastLookup !== undefined &&
        now - lastLookup < CLOSED_WINDOW_LOOKUP_MS
      )
        return;
      this.closedWindowLookups.set(campaign.id, now);
      const agents = await this.agentSessionService.findReadyByCampaign(
        campaign.id,
      );
      for (const agent of agents)
        this.emitWaiting(agent, campaign.id, "outside_calling_window");
      // Only log once per minute to avoid spam (use a simple throttle)
      if (!this.lastWindowLog || now - this.lastWindowLog > 60_000) {
        this.lastWindowLog = now;
        this.logger.warn(
          `Campaign ${campaign.id} outside calling window (${campaign.timezone} ${campaign.workStartMin}-${campaign.workEndMin})`,
        );
      }
      return;
    }
    this.closedWindowLookups.delete(campaign.id);

    // Find ready agents
    const readyAgents = await this.agentSessionService.findReadyByCampaign(
      campaign.id,
    );

    const timezoneBudget = {
      remaining: MAX_CAMPAIGN_TIMEZONE_RESOLUTIONS_PER_TICK,
    };
    for (const agent of readyAgents) {
      if (this.isCoolingDown(agent.id)) continue;
      try {
        await this.assignLeadToAgent(campaign, agent, timezoneBudget);
      } catch (err) {
        this.logger.error({
          event: "dialer.lead_assignment_failed",
          campaignId: campaign.id,
          sessionId: agent.id,
          errorType: err instanceof Error ? err.name : "unknown",
        });
      }
    }
  }

  /**
   * Assign the next eligible lead to a ready agent and initiate the call.
   */
  private async assignLeadToAgent(
    campaign: DialerCampaign,
    agent: DialerAgent,
    timezoneBudget: LeadTimezoneResolutionBudget,
  ): Promise<void> {
    const progressive = campaign.dialerMode === "progressive";

    // Cheap pre-check BEFORE anything is locked or created: an agent who is
    // already on a call elsewhere cannot take a lead, and burning an attempt +
    // a lead lock on every poll tick while they talk would poison campaign
    // analytics. The authoritative (lease-acquiring) check still happens in
    // the dial gates.
    if (progressive) {
      const busy = await this.concurrentCallGuard
        .findOccupyingCall(agent.userId)
        .catch(() => null);
      if (busy) {
        this.emitWaiting(agent, campaign.id, "agent_busy");
        this.logger.debug(
          `Agent ${agent.userId} is on call ${busy.id} — not assigning a lead this tick`,
        );
        return;
      }
    }

    // The shared outbound clock (CPS-002), looked at BEFORE anything is locked
    // or created and without spending any of it: when it is busy this agent
    // simply waits for the next tick. The authoritative grant is the last
    // dial gate, so a tick that races another instance for it still hands the
    // assignment back cleanly.
    if (progressive && this.dispatch) {
      const capacity = await this.dispatch.peek({
        source: "progressive_dial",
        workspace: {
          userId: agent.userId,
          organizationId: campaign.organizationId,
        },
        // The browser dials the lead itself: its grant is the start.
        directStart: true,
      });
      if (!capacity.free) return;
    }

    // Select and lock next lead
    const selected = await this.leadQueueService.selectAndLockNext(
      campaign.id,
      agent.id,
      campaign.maxAttempts,
      agent.organizationId,
      campaign.respectLeadTimezone ? campaign : undefined,
      timezoneBudget,
    );

    if (!selected || selected === "lead_local_schedule") {
      this.emitWaiting(agent, campaign.id, selected ?? "no_eligible_leads");
      this.logger.debug(
        `No eligible leads for agent ${agent.userId} in campaign ${campaign.id}`,
      );
      return;
    }
    const lead = selected;

    // Claim the agent. Reading them as `ready` above proves nothing by now —
    // another tick or another API instance may have claimed them since — so
    // the move to `reserved` is the decision, and it is compare-and-set.
    const reservation = await this.agentSessionService.reserveForLead(
      agent.id,
      lead.id,
      agent.startedAt,
    );
    if (!reservation) {
      this.logger.debug(
        `Agent ${agent.id} was claimed elsewhere — handing lead ${lead.id} back`,
      );
      this.logger.debug({
        event: "dialer.reservation_not_claimed",
        campaignId: campaign.id,
        sessionId: agent.id,
      });
      await this.leadQueueService
        .releaseLead(lead.id, { lockedBy: agent.id, lockedAt: lead.lockedAt })
        .catch((err) =>
          this.logger.warn(`Could not release lead ${lead.id}: ${err}`),
        );
      return;
    }
    agent = { ...agent, reservedAt: reservation.reservedAt };

    this.logger.log(
      `Assigning lead ${lead.id} in campaign ${campaign.id} to session ${agent.id}`,
    );

    // From the claim on, any failure has to hand the assignment back: nothing
    // times a `reserved` session out, so an error here used to leave the agent
    // waiting on a lead that would never be shown or dialed.
    let attemptId: string | null = null;
    let leaseHeld = false;
    try {
      if (!progressive) {
        // Preview mode — the agent reads the lead and presses Dial.
        if (
          !(await this.revalidateDialSchedule(
            campaign,
            agent,
            lead,
            null,
            false,
          ))
        )
          return;
        attemptId = (await this.createAttempt(campaign, agent, lead)).id;
        if (
          !(await this.emitLeadAssigned(campaign, agent, lead, attemptId, true))
        )
          return;
        this.sseBridge.emit(`agent:${agent.id}`, "session.state", {
          status: "reserved",
          attemptId,
          sessionStartedAt: agent.startedAt.toISOString(),
          assignmentVersion: agent.reservedAt?.toISOString(),
        });
        return;
      }

      // Progressive: every gate runs BEFORE the attempt exists, so a refused
      // dial leaves nothing behind to count against the campaign.
      const gate = await this.checkDialGates(campaign, agent, lead);
      if (!gate.allowed) {
        await this.refuseDial(agent, lead, gate.refusal, null);
        return;
      }
      leaseHeld = true;

      attemptId = (await this.createAttempt(campaign, agent, lead)).id;
      await this.emitLeadAssigned(campaign, agent, lead, attemptId);
      await this.startDial(
        campaign,
        agent,
        lead,
        attemptId,
        gate.from,
        gate.destination,
      );
    } catch (err) {
      this.logger.error(
        `Could not assign lead ${lead.id} to agent ${agent.id} — handing it back: ${err}`,
      );
      await this.callAttemptService
        .releaseUndialed({
          agentSessionId: agent.id,
          agentUserId: agent.userId,
          campaignLeadId: lead.id,
          leadLockedAt: lead.lockedAt,
          reservedAt: agent.reservedAt,
          attemptId,
          from: [AgentSessionStatus.reserved],
          to: AgentSessionStatus.ready,
          releaseLease: leaseHeld,
          sessionStartedAt: agent.startedAt,
          blocked: {
            reason: "DISPATCH_FAILED",
            message: "The next call could not be prepared.",
          },
        })
        .catch((releaseErr) =>
          this.logger.error(
            `Could not hand lead ${lead.id} back from agent ${agent.id}: ${releaseErr}`,
          ),
        );
      this.startCooldown(agent.id);
    }
  }

  private emitWaiting(
    agent: DialerAgent,
    campaignId: string,
    reason: string,
  ): void {
    const value = `${agent.startedAt?.getTime() ?? "legacy"}:${reason}`;
    const previous = this.waitingReasons.get(agent.id);
    const now = Date.now();
    if (
      previous?.value === value &&
      now - previous.emittedAt < WAITING_REFRESH_MS
    ) {
      previous.seenAt = now;
      return;
    }
    this.waitingReasons.set(agent.id, { value, seenAt: now, emittedAt: now });
    this.sseBridge.emit(`agent:${agent.id}`, "session.waiting", {
      reason,
      campaignId,
      sessionStartedAt: agent.startedAt?.toISOString(),
    });
    this.logger.debug({
      event: "dialer.waiting",
      campaignId,
      sessionId: agent.id,
      reason,
    });
  }

  private async createAttempt(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
  ): Promise<{ id: string }> {
    return this.callAttemptService.createAttempt({
      campaignId: campaign.id,
      campaignLeadId: lead.id,
      agentSessionId: agent.id,
      agentUserId: agent.userId,
      sessionStartedAt: agent.startedAt,
      reservedAt: agent.reservedAt,
      leadLockedAt: lead.lockedAt,
      attemptNumber: lead.attempts + 1,
    });
  }

  private async emitLeadAssigned(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
    attemptId: string,
    revalidateSchedule = false,
  ): Promise<boolean> {
    this.waitingReasons.delete(agent.id);
    // Get attempt history for this lead
    const history = await this.callAttemptService.getAttemptHistory(lead.id);

    // Load dispositions for the campaign (for the disposition panel)
    const dispositions = await this.dispositionService.listByCampaign(
      campaign.id,
    );
    if (
      revalidateSchedule &&
      !(await this.revalidateDialSchedule(
        campaign,
        agent,
        lead,
        attemptId,
        false,
      ))
    )
      return false;

    // Emit lead.assigned event via SSE bridge. `contact` carries the full
    // briefing (CampaignLeadContact) and `metadata` whatever the import or the
    // list attached to this lead — the agent panel renders both, so a rep opens
    // a call already knowing who they are talking to.
    this.sseBridge.emit(`agent:${agent.id}`, "lead.assigned", {
      id: lead.id,
      campaignLeadId: lead.id,
      contact: lead.contact,
      metadata: lead.metadata ?? null,
      attempts: lead.attempts,
      priority: lead.priority,
      attemptId,
      sessionStartedAt: agent.startedAt?.toISOString(),
      assignmentVersion: agent.reservedAt?.toISOString(),
      history: history
        .filter((h: any) => h.id !== attemptId)
        .map((h: any) => ({
          attemptNumber: h.attemptNumber,
          dispositionCode: h.dispositionCode,
          endedAt: h.endedAt,
          durationSec: h.durationSec,
        })),
      dispositions: dispositions.map((d: any) => ({
        id: d.id,
        code: d.code,
        label: d.label,
        category: d.category,
        color: d.color,
        triggersCallback: d.triggersCallback,
        automaticFollowUp: d.automaticFollowUp,
      })),
    });
    return true;
  }

  /**
   * Resolve the phone number to present as caller ID for a campaign.
   *
   * Priority: the campaign's explicitly assigned purchased number → a verified
   * caller ID → as a last resort, any of the organization's purchased numbers.
   * This keeps outbound dialing working even when no separate caller ID exists.
   */
  private async resolveCallerIdNumber(campaign: {
    callerIdId: string | null;
    numberPurchasedId: string | null;
    organizationId: string | null;
  }): Promise<string | null> {
    // 1. Number explicitly assigned to the campaign.
    if (campaign.numberPurchasedId) {
      const assigned = await this.numberPurchasedRepo.findById(
        campaign.numberPurchasedId,
      );
      if (assigned?.phoneNumber) return assigned.phoneNumber;
    }

    // 2. Verified caller ID (now stored in the NumberPurchased table).
    if (campaign.callerIdId) {
      const callerId = await this.numberPurchasedRepo.findById(
        campaign.callerIdId,
      );
      if (callerId?.phoneNumber) return callerId.phoneNumber;
    }

    // 3. Fall back to any of the organization's purchased numbers.
    if (campaign.organizationId) {
      const purchased = await this.numberPurchasedRepo.findOne({
        organizationId: campaign.organizationId,
        kind: "purchased",
        status: { in: ["active", "assigned"] },
      });
      if (purchased?.phoneNumber) return purchased.phoneNumber;
    }

    return null;
  }

  /**
   * Resolve the caller ID to present for one campaign dial, applying caller-ID
   * rotation when the workspace has it enabled. The campaign's fixed caller ID
   * (see {@link resolveCallerIdNumber}) is passed as the fallback so behavior is
   * unchanged when rotation is off. Caps and number health are respected across
   * the whole campaign because every lead flows through here.
   */
  private async resolveDialCallerId(
    campaign: {
      id: string;
      callerIdId: string | null;
      numberPurchasedId: string | null;
      organizationId: string | null;
      rotationNumberIds?: string[] | null;
    },
    agent: DialerAgent,
    destination: string,
  ): Promise<{ phoneNumber: string | null; reason: RotationReasonValue }> {
    const fixed = await this.resolveCallerIdNumber(campaign);
    const ctx = {
      userId: agent.userId,
      organizationId: campaign.organizationId,
    };
    const result = await this.callerIdRotationService.selectForDial(
      ctx,
      destination,
      { phoneNumber: fixed },
      {
        restrictToNumberIds: campaign.rotationNumberIds ?? undefined,
        logContext: { campaignId: campaign.id, sessionId: agent.id },
      },
    );
    return { phoneNumber: result.phoneNumber, reason: result.reason };
  }

  /**
   * Every check a campaign dial has to pass, run before the browser is told to
   * place anything (CMP-008). Refusing here is what keeps a leg from being
   * placed only for the `call.initiated` backstop to tear it down.
   *
   * On success the caller holds the one-call-at-a-time lease and must give it
   * back if the dial does not go ahead.
   */
  private async checkDialGates(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
  ): Promise<DialGate> {
    const refuse = (refusal: DialRefusal): DialGate => ({
      allowed: false,
      refusal,
    });

    // Same enablement and credit rule as the backstop on `call.initiated`.
    const user = await this.userService.getCachedUserById(agent.userId);
    if (user?.canCall === false) {
      return refuse({
        reason: "CALLING_DISABLED",
        message: "Outbound calling is disabled for this user.",
        to: AgentSessionStatus.offline,
      });
    }
    if (!user?.freeCallTrial) {
      // Let a failed lookup throw: read as a zero balance, a transient error
      // paused the session as out of credit.
      const balance = await this.creditService.getBalance({
        userId: agent.userId,
        organizationId: campaign.organizationId,
      });
      if (balance <= 0) {
        return refuse({
          reason: "NO_CREDIT",
          message: NO_CREDIT_MESSAGE,
          to: AgentSessionStatus.paused,
        });
      }
    }

    // The queue keeps Do Not Call leads out by the number as stored. A lead
    // stored another way is dialed on its E.164 form, and the list may spell
    // that number differently again (`12125550001`, `+1 212…`), so the
    // complete number is checked in any spelling — before any lease is taken.
    const destination = dialDestination(lead);
    if (
      destination !== lead.contact.phoneNumber &&
      (await this.complianceService.isOnDNCInAnySpelling(
        { userId: agent.userId, organizationId: campaign.organizationId },
        destination,
      ))
    ) {
      return refuse({
        reason: "ON_DNC",
        message: "Skipped a lead whose number is on the Do Not Call list.",
        to: AgentSessionStatus.ready,
        deferLead: true,
        deferMs: DNC_LEAD_DEFER_MS,
        leadOnly: true,
      });
    }

    // One call at a time per user, across every device. The agent may be on a
    // manual call from the web dialer, the extension or a desk phone — don't
    // push a campaign lead on top of it.
    const decision = await this.concurrentCallGuard.requestDial(agent.userId, {
      deviceId: campaignDialDeviceId(agent.id),
      deviceLabel: "a campaign session",
      source: "campaign",
      organizationId: campaign.organizationId,
    });
    if (!decision.allowed) {
      return refuse({
        reason: "CONCURRENT_CALL",
        message: decision.message,
        to: AgentSessionStatus.ready,
      });
    }

    // The last rule before the browser is told to dial: the shared outbound
    // clock (CPS-002). A person's click (preview) waits a moment and is never
    // refused; a progressive dial that finds the clock busy hands the agent
    // straight back, quietly, and is tried again a moment later.
    const pace = async (): Promise<DialGate | null> => {
      if (!this.dispatch) return null;
      const progressive = campaign.dialerMode === "progressive";
      const decision = await this.dispatch.admit({
        source: progressive ? "progressive_dial" : "preview_dial",
        workspace: {
          userId: agent.userId,
          organizationId: campaign.organizationId,
        },
        countAttempt: false,
        // Nothing of the leg passes the server: this grant is its start.
        directStart: true,
        ...(progressive ? { maxWaitMs: 0 } : {}),
      });
      if (decision.granted) return null;
      await this.releaseLease(agent);
      return refuse({
        reason: "DISPATCH_PACED",
        message: "The line is busy placing other calls; trying again shortly.",
        to: AgentSessionStatus.ready,
        quiet: true,
        cooldownMs: decision.retryAfterMs,
      });
    };

    // A campaign on the workspace's own carrier goes out with the caller ID its
    // PBX presents: Ringee caller IDs and rotation do not apply. The route
    // itself is checked when the dial is prepared (`prepareCarrierDial`).
    if (campaign.externalNumberId) {
      const paced = await pace();
      if (paced) return paced;
      return {
        allowed: true,
        from: { externalNumberId: campaign.externalNumberId },
        destination,
      };
    }

    // Resolve caller ID phone number (rotation-aware; falls back to the
    // campaign's fixed caller ID / purchased number when rotation is off).
    // No caller ID means the dialer refuses to place a call with a fabricated
    // CLI, so the dial is over — the slot goes straight back.
    let selection: { phoneNumber: string | null; reason: RotationReasonValue };
    try {
      selection = await this.resolveDialCallerId(campaign, agent, destination);
    } catch (err) {
      await this.releaseLease(agent);
      this.logger.warn({
        event: "dialer.caller_id_selection_failed",
        campaignId: campaign.id,
        sessionId: agent.id,
        errorType: err instanceof Error ? err.name : "unknown",
      });
      return refuse({
        reason: "CALLER_ID_UNAVAILABLE",
        message: "A caller ID could not be picked right now. Retrying shortly.",
        to: AgentSessionStatus.ready,
      });
    }
    if (!selection.phoneNumber) {
      await this.releaseLease(agent);
      return refuse(callerIdRefusal(selection.reason));
    }

    const paced = await pace();
    if (paced) return paced;
    return {
      allowed: true,
      from: { callerIdNumber: selection.phoneNumber },
      destination,
    };
  }

  /**
   * Undo an assignment the gates refused. The agent is told why, and ends up
   * where that reason puts them: straight back to `ready` (after a cooldown)
   * when the next lead may well be dialable, `paused` when nothing will change
   * until someone acts, `offline` when the account cannot call at all.
   */
  private async refuseDial(
    agent: DialerAgent,
    lead: DialerLead,
    refusal: DialRefusal,
    attemptId: string | null,
  ): Promise<void> {
    if (refusal.quiet) {
      this.logger.debug(
        `Lead ${lead.id} for agent ${agent.id} waits its turn on the outbound clock (${refusal.cooldownMs ?? 0} ms)`,
      );
    } else {
      this.logger.warn(
        `Not dialing lead ${lead.id} for agent ${agent.id}: ${refusal.reason} — ${refusal.message}`,
      );
    }
    await this.callAttemptService.releaseUndialed({
      agentSessionId: agent.id,
      agentUserId: agent.userId,
      campaignLeadId: lead.id,
      leadLockedAt: lead.lockedAt,
      reservedAt: agent.reservedAt,
      attemptId,
      from: [AgentSessionStatus.reserved],
      to: refusal.to,
      sessionStartedAt: agent.startedAt,
      deferLeadUntil: refusal.deferLead
        ? new Date(Date.now() + (refusal.deferMs ?? UNDIALABLE_LEAD_DEFER_MS))
        : undefined,
      blocked: refusal.quiet
        ? undefined
        : {
            reason: refusal.reason,
            message: refusal.message,
            ...(refusal.leadOnly ? { leadSkipped: true } : {}),
          },
      offlineReason:
        refusal.to === AgentSessionStatus.offline
          ? "account_disabled"
          : undefined,
    });
    if (refusal.to === AgentSessionStatus.ready) {
      this.startCooldown(
        agent.id,
        refusal.leadOnly ? SKIPPED_LEAD_COOLDOWN_MS : refusal.cooldownMs,
      );
    }
  }

  /**
   * Pre-dial a lead through the workspace's own carrier: the same pre-flight
   * the web dialer runs (`CallService.prepareExternalOutbound`), with the
   * attempt stored on the call so the call's own webhooks settle it. A refused
   * pre-dial is handed back like any refused dial (CMP-013); null then.
   */
  private async prepareCarrierDial(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
    attemptId: string,
    externalNumberId: string,
    destination: string,
  ): Promise<{ callerIdNumber: string; carrierRoute: CarrierRoute } | null> {
    try {
      const route = await this.callService.prepareExternalOutbound(
        { userId: agent.userId, organizationId: campaign.organizationId },
        externalNumberId,
        destination,
        { callAttemptId: attemptId },
      );
      return {
        callerIdNumber: route.phoneNumber,
        carrierRoute: {
          destinationUri: route.destinationUri,
          callToken: route.callToken,
        },
      };
    } catch (err) {
      this.logger.warn(
        `Could not pre-dial lead ${lead.id} through the external carrier (agent ${agent.id}): ${err}`,
      );
      await this.releaseLease(agent);
      await this.refuseDial(agent, lead, carrierRefusal(err), attemptId);
      return null;
    }
  }

  /** A pre-dial nobody is going to place must not wait out its TTL. */
  private async abandonCarrierDial(
    campaign: DialerCampaign,
    agent: DialerAgent,
    callToken: string,
  ): Promise<void> {
    await this.callService
      .abandonExternalOutbound(
        { userId: agent.userId, organizationId: campaign.organizationId },
        callToken,
      )
      .catch((err) =>
        this.logger.warn(
          `Could not close the external carrier pre-dial of agent ${agent.id}: ${err}`,
        ),
      );
  }

  /**
   * Tell the browser to place the call — if the agent is still reserved for
   * this very lead. Anything that moved them in the meantime (the session was
   * ended, or started again in another tab) means this dial must not happen.
   */
  private async startDial(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
    attemptId: string,
    from: DialFrom,
    destination: string,
  ): Promise<void> {
    let callerIdNumber: string;
    let carrierRoute: CarrierRoute | undefined;
    let dispatched = false;
    let ownsDispatch = false;
    try {
      if (
        !(await this.revalidateDialSchedule(campaign, agent, lead, attemptId))
      )
        return;
      if ("externalNumberId" in from) {
        const prepared = await this.prepareCarrierDial(
          campaign,
          agent,
          lead,
          attemptId,
          from.externalNumberId,
          destination,
        );
        if (!prepared) return;
        ({ callerIdNumber, carrierRoute } = prepared);
        // Carrier preparation can wait on I/O. Check current settings/destination
        // again before anything is dispatched, and release its unused pre-dial.
        const preparedSchedule = await this.revalidateDialSchedule(
          campaign,
          agent,
          lead,
          attemptId,
        );
        if (!preparedSchedule) return;
      } else {
        callerIdNumber = from.callerIdNumber;
      }

      const marked = await this.callAttemptService
        .markDialing(attemptId)
        .catch((err) => {
          this.logger.error(
            `Could not mark attempt ${attemptId} dialing: ${err}`,
          );
          throw err;
        });
      // Only the created -> dialing winner owns dispatch and its cleanup.
      // A repeated preview request must not release or delete that winner.
      if (!marked) return;
      ownsDispatch = true;
      const moved = await this.agentSessionService.transitionIf(
        agent.id,
        {
          from: [AgentSessionStatus.reserved],
          currentLeadId: lead.id,
          startedAt: agent.startedAt,
          reservedAt: agent.reservedAt,
        },
        AgentSessionStatus.dialing,
      );

      if (!moved) {
        this.logger.warn(
          `Agent ${agent.id} is no longer reserved for lead ${lead.id} — not placing the call`,
        );
        const released = await this.callAttemptService.releaseUndialed({
          agentSessionId: agent.id,
          agentUserId: agent.userId,
          campaignLeadId: lead.id,
          leadLockedAt: lead.lockedAt,
          reservedAt: agent.reservedAt,
          attemptId,
          from: [AgentSessionStatus.reserved],
          to: AgentSessionStatus.ready,
          releaseLease: true,
          sessionStartedAt: agent.startedAt,
        });
        if (!released) {
          // The session left on its own; the lease this dial took and the
          // attempt nobody will dial are still ours to clean up.
          await this.releaseLease(agent);
          await this.callAttemptService
            .discardUndialed(attemptId)
            .catch(() => false);
        }
        this.startCooldown(agent.id);
        return;
      }

      // Publish while holding the same assignment fence as cancellation. This
      // callback must remain synchronous; carrier preparation already finished.
      let waitingReason: string | null = "no_eligible_leads";
      const published = await this.callAttemptService.withDialDispatchFence(
        { userId: agent.userId, organizationId: agent.organizationId },
        {
          attemptId,
          campaignId: campaign.id,
          campaignLeadId: lead.id,
          agentSessionId: agent.id,
          sessionStartedAt: agent.startedAt,
          reservedAt: agent.reservedAt,
          leadLockedAt: lead.lockedAt,
          states: [AgentSessionStatus.dialing],
        },
        (snapshot) => {
          waitingReason = this.dialSnapshotWaitingReason(snapshot, agent, lead);
          if (waitingReason) return false;
          this.sseBridge.emit(`agent:${agent.id}`, "session.state", {
            status: "dialing",
            attemptId,
            sessionStartedAt: agent.startedAt?.toISOString(),
            assignmentVersion: agent.reservedAt?.toISOString(),
          });
          // Emit call.initiate event — frontend uses this to place the WebRTC call.
          // A carrier dial also carries where to send the leg and its signed token.
          const instruction = {
            attemptId,
            sessionStartedAt: agent.startedAt?.toISOString(),
            assignmentVersion: agent.reservedAt?.toISOString(),
            phoneNumber: destination,
            callerIdNumber,
            ...(carrierRoute
              ? { carrierRoute }
              : {
                  // The campaign's workspace pays for the leg; the browser carries
                  // this back so the server need not trust its own headers.
                  dialToken: this.callService.issueDialAuthorization(
                    {
                      userId: agent.userId,
                      organizationId:
                        campaign.organizationId ?? agent.organizationId,
                    },
                    destination,
                    callerIdNumber,
                  ),
                }),
          };
          dispatched = true;
          this.sseBridge.emit(
            `agent:${agent.id}`,
            "call.initiate",
            instruction,
          );

          this.logger.log(
            `Call initiated for lead ${lead.id} in campaign ${campaign.id} (session: ${agent.id}, attempt: ${attemptId}${carrierRoute ? ", external carrier" : ""})`,
          );
          return true;
        },
      );
      if (!published)
        await this.releaseForSchedule(
          campaign,
          agent,
          lead,
          attemptId,
          [AgentSessionStatus.dialing],
          true,
          waitingReason ?? "no_eligible_leads",
        );
    } catch (error) {
      // Before claiming, cleanup must win the same created -> dialing CAS.
      // A competing request may already own this assignment even while its
      // session is still reserved. Never release that request's attempt/lease.
      if (
        !dispatched &&
        (ownsDispatch ||
          (await this.callAttemptService
            .markDialing(attemptId)
            .catch(() => false)))
      )
        await this.releaseForSchedule(
          campaign,
          agent,
          lead,
          attemptId,
          [AgentSessionStatus.reserved, AgentSessionStatus.dialing],
          true,
          null,
        );
      throw error;
    } finally {
      if (carrierRoute && !dispatched)
        await this.abandonCarrierDial(campaign, agent, carrierRoute.callToken);
    }
  }

  /**
   * Initiate a call via Telnyx WebRTC for an assignment that already has its
   * attempt — the preview Dial button. Runs the same gates as a progressive
   * dial before telling the frontend to place the call.
   */
  async initiateCall(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
    attemptId: string,
  ): Promise<void> {
    if (
      !(await this.revalidateDialSchedule(
        campaign,
        agent,
        lead,
        attemptId,
        false,
      ))
    )
      return;
    const gate = await this.checkDialGates(campaign, agent, lead);
    if (!gate.allowed) {
      await this.refuseDial(agent, lead, gate.refusal, attemptId);
      return;
    }
    await this.startDial(
      campaign,
      agent,
      lead,
      attemptId,
      gate.from,
      gate.destination,
    );
  }

  private isScheduleEligible(
    schedule: CampaignCallingWindow,
    phoneNumber: string,
  ): boolean {
    return schedule.respectLeadTimezone
      ? evaluateLeadCallingWindow(schedule, phoneNumber).eligible
      : this.complianceService.isWithinCallingWindow(schedule);
  }

  private dialSnapshotWaitingReason(
    snapshot: CampaignDialScheduleSnapshot,
    agent: DialerAgent,
    lead: DialerLead,
  ): string | null {
    if (
      snapshot.status !== "active" ||
      snapshot.organizationId !== agent.organizationId ||
      snapshot.phoneNumber !== lead.contact.phoneNumber
    )
      return "no_eligible_leads";
    if (this.isScheduleEligible(snapshot, snapshot.phoneNumber)) return null;
    return snapshot.respectLeadTimezone
      ? "lead_local_schedule"
      : "outside_calling_window";
  }

  /** Re-read mutable settings and the destination before dispatching a dial. */
  private async revalidateDialSchedule(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
    attemptId: string | null,
    releaseLease = true,
    from: AgentSessionStatus[] = [AgentSessionStatus.reserved],
  ): Promise<CampaignCallingWindow | null> {
    const current = await this.callAttemptService.getDialScheduleSnapshot(
      { userId: agent.userId, organizationId: agent.organizationId },
      {
        attemptId,
        campaignId: campaign.id,
        campaignLeadId: lead.id,
        agentSessionId: agent.id,
        sessionStartedAt: agent.startedAt,
        reservedAt: agent.reservedAt,
        leadLockedAt: lead.lockedAt,
        states: from,
      },
    );
    const reason = current
      ? this.dialSnapshotWaitingReason(current, agent, lead)
      : "no_eligible_leads";
    if (current && reason === null) {
      return current;
    }
    await this.releaseForSchedule(
      current ? { ...campaign, ...current } : campaign,
      agent,
      lead,
      attemptId,
      from,
      releaseLease,
      reason,
    );
    return null;
  }

  private async releaseForSchedule(
    campaign: DialerCampaign,
    agent: DialerAgent,
    lead: DialerLead,
    attemptId: string | null,
    from: AgentSessionStatus[],
    releaseLease = true,
    waitingReason: string | null = campaign.respectLeadTimezone
      ? "lead_local_schedule"
      : "outside_calling_window",
  ): Promise<void> {
    const released = await this.callAttemptService.releaseUndialed({
      agentSessionId: agent.id,
      agentUserId: agent.userId,
      campaignLeadId: lead.id,
      leadLockedAt: lead.lockedAt,
      reservedAt: agent.reservedAt,
      attemptId,
      from,
      to: AgentSessionStatus.ready,
      releaseLease,
      sessionStartedAt: agent.startedAt,
      blocked:
        waitingReason !== null
          ? undefined
          : {
              reason: "DISPATCH_FAILED",
              message: "The next call could not be prepared.",
            },
    });
    if (released && waitingReason)
      this.emitWaiting(agent, campaign.id, waitingReason);
  }

  /**
   * Manual dial trigger for preview mode.
   */
  async manualDial(
    ctx: OwnershipContext,
    sessionId: string,
    campaignId: string,
  ): Promise<void> {
    const session = await this.agentSessionService.getById(sessionId);

    if (
      session.userId !== ctx.userId ||
      session.organizationId !== ctx.organizationId
    ) {
      throw new ForbiddenException(
        "Agent session does not belong to this workspace",
      );
    }

    if (session.status !== AgentSessionStatus.reserved) {
      throw new Error("Agent is not in reserved state");
    }

    if (!session.currentLeadId) {
      throw new Error("No lead assigned to session");
    }
    if (session.campaignId !== campaignId) {
      throw new Error("Campaign does not match the agent session");
    }
    // An agent taken off the campaign keeps no right to its next call, even
    // with a lead still on screen.
    if (!(await this.agentSessionService.mayDialCampaign(session))) {
      throw new ForbiddenException(
        "You are no longer assigned to this campaign",
      );
    }

    const campaign = await this.campaignRepo.findById(campaignId);
    if (!campaign) throw new Error("Campaign not found");
    if (campaign.qualificationSettings) {
      const lead = await this.leadQueueService.getLeadById(
        session.currentLeadId,
      );
      const attempt =
        lead &&
        (await this.callAttemptService.findUndialedForSession(
          session.id,
          lead.id,
        ));
      if (lead && lead.campaignId === campaignId)
        await this.callAttemptService.releaseUndialed({
          agentSessionId: session.id,
          agentUserId: session.userId,
          campaignLeadId: lead.id,
          leadLockedAt: lead.lockedAt,
          attemptId: attempt?.id ?? null,
          sessionStartedAt: session.startedAt,
          reservedAt: session.reservedAt,
          from: [AgentSessionStatus.reserved],
          to: AgentSessionStatus.ready,
        });
      throw new ForbiddenException(
        "This campaign is executed by its Lead Qualification agent.",
      );
    }
    // Pausing a campaign stops its calls, including a lead already on an
    // agent's screen: every new campaign call needs the campaign active now.
    if (campaign.status !== "active") {
      throw new ConflictException(
        "This campaign is not active. Dialing resumes when it is reactivated.",
      );
    }

    // Get the lead's phone number
    const lead = await this.leadQueueService.getLeadById(session.currentLeadId);
    if (!lead?.contact?.phoneNumber || lead.campaignId !== campaignId) {
      throw new Error("No dialable lead in this campaign");
    }

    const attempt = await this.callAttemptService.findUndialedForSession(
      session.id,
      lead.id,
    );

    // A preview lead can sit on screen long enough for the orphaned-lock sweep
    // to hand it back to the queue — and to another agent. Dialing it now would
    // put two agents on the same prospect (CMP-003).
    if (lead.lockedBy !== session.id || !attempt) {
      await this.callAttemptService.releaseUndialed({
        agentSessionId: session.id,
        agentUserId: session.userId,
        campaignLeadId: lead.id,
        leadLockedAt: lead.lockedAt,
        attemptId: attempt?.id ?? null,
        sessionStartedAt: session.startedAt,
        reservedAt: session.reservedAt,
        from: [AgentSessionStatus.reserved],
        to: AgentSessionStatus.ready,
      });
      throw new ConflictException(
        "This lead is no longer assigned to you. The next one is on its way.",
      );
    }

    // Preview and progressive modes share the same concurrency reservation,
    // rotation refusal, and assignment cleanup before emitting a dial.
    await this.initiateCall(campaign, session, lead, attempt.id);
  }

  /**
   * Skip the current lead and move to the next one.
   */
  async skipLead(sessionId: string): Promise<void> {
    const session = await this.agentSessionService.getById(sessionId);

    // Nothing is assigned yet — there is nothing to skip.
    if (session.status === AgentSessionStatus.ready) return;

    if (session.status !== AgentSessionStatus.reserved) {
      throw new Error("Cannot skip lead in current state");
    }
    if (!session.currentLeadId) return;

    const lead = await this.leadQueueService.getLeadById(session.currentLeadId);

    const attempt = await this.callAttemptService.findUndialedForSession(
      session.id,
      session.currentLeadId,
    );
    const released = await this.callAttemptService.releaseUndialed({
      agentSessionId: session.id,
      agentUserId: session.userId,
      campaignLeadId: session.currentLeadId,
      leadLockedAt: lead?.lockedAt ?? null,
      reservedAt: session.reservedAt,
      attemptId: attempt?.id ?? null,
      sessionStartedAt: session.startedAt,
      from: [AgentSessionStatus.reserved],
      to: AgentSessionStatus.ready,
      // Behind the leads not tried yet. Released as it was, the skipped lead is
      // the first one the next tick would hand straight back.
      deferLeadUntil: new Date(),
    });
    if (!released)
      throw new ConflictException(
        "This lead assignment has changed. Try again.",
      );
  }

  /**
   * The browser could not place the call it was told to — its phone line was
   * not connected, the microphone was refused, the leg failed before the
   * provider acknowledged it. Before this existed nothing ever told the server,
   * and the agent sat in `dialing` for good.
   *
   * The session is paused, not returned to `ready`: whatever broke this dial
   * breaks the next one too, and the agent should see why before resuming.
   */
  async abandonDial(
    ctx: OwnershipContext,
    sessionId: string,
    attemptId: string,
    reason?: string,
    callToken?: string,
  ): Promise<{ released: boolean }> {
    const session = await this.agentSessionService.getById(sessionId);
    if (
      session.userId !== ctx.userId ||
      session.organizationId !== ctx.organizationId
    ) {
      throw new ForbiddenException(
        "Agent session does not belong to this workspace",
      );
    }

    const attempt = await this.callAttemptService.getAttemptById(attemptId);
    if (!attempt || attempt.agentSessionId !== sessionId) {
      throw new NotFoundException("Call attempt not found");
    }
    // Once the provider reported a leg, its webhooks settle the attempt.
    if (attempt.callId || attempt.status !== CallAttemptStatus.dialing) {
      return { released: false };
    }

    const known =
      reason &&
      Object.prototype.hasOwnProperty.call(ABANDONED_DIAL_MESSAGES, reason)
        ? reason
        : null;
    const lead = await this.leadQueueService.getLeadById(
      attempt.campaignLeadId,
    );
    const released = await this.callAttemptService.releaseUndialed({
      agentSessionId: sessionId,
      agentUserId: session.userId,
      campaignLeadId: attempt.campaignLeadId,
      leadLockedAt: lead?.lockedAt ?? null,
      reservedAt: session.reservedAt,
      attemptId,
      from: [AgentSessionStatus.dialing],
      sessionStartedAt: session.startedAt,
      to: AgentSessionStatus.paused,
      releaseLease: true,
      blocked: {
        reason: "DIAL_FAILED",
        message: ABANDONED_DIAL_MESSAGES[known ?? "dial_failed"],
      },
    });
    if (released) {
      this.logger.warn(
        `Browser abandoned dial for attempt ${attemptId} (session ${sessionId}, ${known ?? "dial_failed"}) — session paused`,
      );
      // A carrier dial's pre-dial is closed now rather than at its TTL. The
      // token is verified and only ever closes a pending call of this caller.
      if (callToken)
        await this.callService
          .abandonExternalOutbound(ctx, callToken)
          .catch((err) =>
            this.logger.warn(
              `Could not close the external carrier pre-dial of attempt ${attemptId}: ${err}`,
            ),
          );
    }
    return { released };
  }

  /**
   * Safety net for dials that will never happen: a session still `dialing` a
   * lead whose attempt has had no provider leg for {@link STALLED_DIAL_MS}.
   * Without it one lost `call.initiate` — the browser was reconnecting at that
   * instant — left the agent in `dialing` for good, with the lead locked.
   */
  private async sweepStalledDials(now = Date.now()): Promise<void> {
    if (now - this.lastStalledDialSweepAt < STALLED_DIAL_SWEEP_EVERY_MS) {
      return;
    }
    this.lastStalledDialSweepAt = now;
    this.pruneCooldowns(now);

    const sessions = await this.agentSessionService.findDialing();
    for (const session of sessions) {
      if (!session.currentLeadId) continue;
      const attempt = await this.callAttemptService.findUndialedForSession(
        session.id,
        session.currentLeadId,
      );
      if (
        !attempt ||
        now - new Date(attempt.initiatedAt).getTime() < STALLED_DIAL_MS
      ) {
        continue;
      }

      this.logger.warn(
        `Dial for attempt ${attempt.id} (session ${session.id}) never reached the provider — pausing the session`,
      );
      await this.callAttemptService.releaseUndialed({
        agentSessionId: session.id,
        agentUserId: session.userId,
        campaignLeadId: session.currentLeadId,
        attemptId: attempt.id,
        sessionStartedAt: session.startedAt,
        reservedAt: session.reservedAt,
        from: [AgentSessionStatus.dialing],
        leadLockedAt: session.leadLockedAt,
        to: AgentSessionStatus.paused,
        releaseLease: true,
        blocked: {
          reason: "DIAL_TIMEOUT",
          message:
            "The call never connected. Dialing is paused — resume when you're ready.",
        },
      });
    }

    // A process can die after ready -> reserved and before creating the
    // attempt. Preview reservations are deliberate; only progressive ones
    // qualify, and the existing dispatch timeout is the recovery boundary.
    const reserved = await this.agentSessionService.findStalledReservations(
      new Date(now - STALLED_DIAL_MS),
    );
    for (const session of reserved) {
      if (!session.currentLeadId) continue;
      const attempt = await this.callAttemptService.findUndialedForSession(
        session.id,
        session.currentLeadId,
      );
      const released = await this.callAttemptService.releaseUndialed({
        agentSessionId: session.id,
        agentUserId: session.userId,
        campaignLeadId: session.currentLeadId,
        attemptId: attempt?.id,
        sessionStartedAt: session.startedAt,
        reservedAt: session.reservedAt,
        from: [AgentSessionStatus.reserved],
        leadLockedAt: session.leadLockedAt,
        to: AgentSessionStatus.paused,
        releaseLease: true,
        blocked: {
          reason: "DIAL_TIMEOUT",
          message:
            "The next call was interrupted before dialing. Dialing is paused — resume when you're ready.",
        },
      });
      if (!released) continue;
      this.logger.warn({
        event: "dialer.reservation_recovered",
        campaignId: session.campaignId,
        sessionId: session.id,
        leadId: session.currentLeadId,
      });
    }
  }

  private async releaseLease(agent: DialerAgent): Promise<void> {
    await this.concurrentCallGuard
      .releasePending(agent.userId, campaignDialDeviceId(agent.id))
      .catch((err) =>
        this.logger.warn(
          `Could not release the dial lease of agent ${agent.id}: ${err}`,
        ),
      );
  }

  private startCooldown(agentSessionId: string, ms?: number): void {
    this.cooldownUntil.set(
      agentSessionId,
      // A refused dial waits the standard cooldown; a dial that only has to
      // wait its turn comes back when the clock does.
      Date.now() +
        (ms
          ? Math.min(ms + 50, REFUSED_DIAL_COOLDOWN_MS)
          : REFUSED_DIAL_COOLDOWN_MS),
    );
  }

  private isCoolingDown(agentSessionId: string): boolean {
    const until = this.cooldownUntil.get(agentSessionId);
    if (until === undefined) return false;
    if (Date.now() < until) return true;
    this.cooldownUntil.delete(agentSessionId);
    return false;
  }

  private pruneCooldowns(now: number): void {
    for (const [id, until] of this.cooldownUntil) {
      if (until <= now) this.cooldownUntil.delete(id);
    }
    for (const [id, entry] of this.waitingReasons) {
      if (now - entry.seenAt > STALLED_DIAL_MS) this.waitingReasons.delete(id);
    }
    for (const [id, seenAt] of this.closedWindowLookups) {
      if (now - seenAt > STALLED_DIAL_MS) this.closedWindowLookups.delete(id);
    }
  }
}
