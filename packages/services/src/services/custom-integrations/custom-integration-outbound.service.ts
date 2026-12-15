import { Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "crypto";
import {
  AiVoiceAgentCall,
  AiVoiceAgentCallRepository,
  AiVoiceAgentRepository,
  Call,
  CallRepository,
  CustomIntegrationDeliveryRepository,
  CustomIntegrationEventType,
  CustomIntegrationRepository,
  User,
  UserEmail,
  UserRepository,
} from "@ringee/database";
import {
  OUTBOUND_EVENT_ENUM_TO_NAME,
  OutboundEventEnum,
  OutboundEventName,
  OwnershipContext,
  workspaceKeyOf,
} from "@ringee/platform";
import {
  buildCallDetailData,
  buildCallEventData,
  buildCallOutcomeData,
  callOwnershipFromCall,
  pickCallTerminalEvent,
  primaryEmailOf,
  userRef,
  voiceAgentExternalId,
  voiceAgentRef,
} from "./custom-integration-event-builders";

/** `UserRepository.findById` loads the addresses; the model type omits them. */
type UserWithEmails = User & { emails?: UserEmail[] };

interface OutboundEventInput {
  ctx: OwnershipContext;
  eventEnum: CustomIntegrationEventType;
  subjectId: string;
  /** Stable identity for one event transition; defaults to the subject. */
  dedupeKey?: string;
  data: Record<string, unknown>;
  occurredAt?: Date;
  /** Durable producers must observe failure so their journal can retry. */
  throwOnError?: boolean;
}

export interface OutboundEventEnvelope {
  event: OutboundEventName;
  eventId: string;
  occurredAt: string;
  workspaceId: string;
  integrationId: string;
  data: Record<string, unknown>;
}

@Injectable()
export class CustomIntegrationOutboundService {
  private readonly logger = new Logger(CustomIntegrationOutboundService.name);

  constructor(
    private readonly integrations: CustomIntegrationRepository,
    private readonly deliveries: CustomIntegrationDeliveryRepository,
    private readonly agentCalls: AiVoiceAgentCallRepository,
    private readonly users: UserRepository,
    private readonly voiceAgents: AiVoiceAgentRepository,
    private readonly calls: CallRepository,
  ) {}

  /**
   * Publish the terminal event for a persisted call through the canonical
   * workspace fan-out. More than one provider callback may report the same
   * ending; `enqueue`'s per-integration dedupe key makes those replays safe.
   */
  async enqueueCallTerminal(call: Call): Promise<void> {
    const ctx = callOwnershipFromCall(call);
    if (!ctx) return;

    await this.enqueue({
      ctx,
      eventEnum: pickCallTerminalEvent(call),
      subjectId: call.id,
      data: buildCallEventData(call),
      occurredAt: call.endedAt ?? undefined,
    });
  }

  /**
   * Publish an outcome a person just recorded on a call — from any surface:
   * the web and extension dialers, the mobile app, a magic-link session, a
   * campaign disposition or the MCP. `call` is the row the outcome write
   * returned, and its `updatedAt` is that write's revision: a replay of the
   * same write is deduplicated, while a later change — another outcome, or a
   * note added to the same one — is a new event. Keyed on the call alone, every
   * change after the first was silently dropped.
   */
  async enqueueCallOutcomeUpdated(call: Call): Promise<void> {
    const ctx = callOwnershipFromCall(call);
    if (!ctx || !call.outcome) return;

    await this.enqueue({
      ctx,
      eventEnum: "call_outcome_updated",
      subjectId: call.id,
      dedupeKey: `${call.id}:outcome:${call.outcome}:${call.updatedAt.toISOString()}`,
      data: buildCallOutcomeData(call),
      occurredAt: call.updatedAt,
    });
  }

  /**
   * The telephony call a public API id refers to, inside the caller's workspace.
   *
   * A call has two ids a workflow meets: the one an event carries as
   * `data.callId` (the call itself), and the one Start Call returned (the AI
   * voice agent's run of it, `data.agentCallId`). Both are accepted, so a
   * workflow can pass along whichever it holds. Each is looked up through its
   * workspace-scoped read, so an id from elsewhere resolves to nothing.
   */
  async resolveCallId(
    ctx: OwnershipContext,
    id: string,
  ): Promise<string | null> {
    const call = await this.calls.findByIdForOwner(ctx, id);
    if (call) return call.id;
    const agentCall = await this.agentCalls.findByIdForOwner(ctx, id);
    return agentCall?.callId ?? null;
  }

  /**
   * The call exactly as an outbound event carries it in `data.call` (HOOK-010):
   * one shape for the webhook and for the public REST read, so a workflow that
   * reacts to `call.completed` and one that fetches the call later parse the
   * same object. A call from another workspace — or one that does not exist —
   * is `null`, the same answer.
   */
  async getCallDetail(
    ctx: OwnershipContext & { memberScopeUserId?: string },
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const callId = await this.resolveCallId(ctx, id);
    if (!callId) return null;
    const call = await this.calls.findEventDetailForOwner(
      ctx,
      callId,
      ctx.memberScopeUserId,
    );
    return call ? buildCallDetailData(call) : null;
  }

  /**
   * Fan out an event to every active custom integration in the workspace that
   * is subscribed to it AND has an outbound URL configured. Errors are logged
   * unless a durable producer requests failure propagation.
   */
  async enqueue(input: OutboundEventInput): Promise<void> {
    await this.enqueueWithSubscribers(input, () =>
      this.integrations.findActiveSubscribed(input.ctx, input.eventEnum),
    );
  }

  /** Resolve subscribers once per workspace/event in this batch, with bounded fan-out. */
  async enqueueBatch(inputs: OutboundEventInput[]): Promise<void> {
    const subscribers = new Map<
      string,
      ReturnType<CustomIntegrationRepository["findActiveSubscribed"]>
    >();
    const concurrency = 5;
    for (let offset = 0; offset < inputs.length; offset += concurrency) {
      await Promise.all(
        inputs.slice(offset, offset + concurrency).map((input) =>
          this.enqueueWithSubscribers(input, () => {
            const key = JSON.stringify([
              workspaceKeyOf(input.ctx),
              input.eventEnum,
            ]);
            let pending = subscribers.get(key);
            if (!pending) {
              pending = this.integrations
                .findActiveSubscribed(input.ctx, input.eventEnum)
                .catch((error: unknown) => {
                  subscribers.delete(key);
                  throw error;
                });
              subscribers.set(key, pending);
            }
            return pending;
          }),
        ),
      );
    }
  }

  private async enqueueWithSubscribers(
    input: OutboundEventInput,
    findSubscribers: () => ReturnType<
      CustomIntegrationRepository["findActiveSubscribed"]
    >,
  ): Promise<void> {
    try {
      const integrations = await findSubscribers();
      if (integrations.length === 0) return;

      const eventName =
        OUTBOUND_EVENT_ENUM_TO_NAME[input.eventEnum as OutboundEventEnum];
      const occurredAt = (input.occurredAt ?? new Date()).toISOString();
      const data = await this.withActors(input.ctx, input.data);

      for (const integration of integrations) {
        if (!integration.outboundUrl) continue;
        const eventId = `evt_${randomUUID().replace(/-/g, "")}`;
        const envelope: OutboundEventEnvelope = {
          event: eventName,
          eventId,
          occurredAt,
          workspaceId: integration.organizationId ?? integration.userId,
          integrationId: integration.id,
          data,
        };
        await this.deliveries.enqueue({
          integrationId: integration.id,
          eventType: input.eventEnum,
          subjectId: input.subjectId,
          destinationUrl: integration.outboundUrl,
          payload: envelope as unknown as Record<string, unknown>,
          dedupeKey: `${integration.id}:${input.eventEnum}:${input.dedupeKey ?? input.subjectId}:v1`,
        });
      }
    } catch (err) {
      if (input.throwOnError)
        throw new Error("Outbound event could not be queued.");
      this.logger.error(
        `custom-integration enqueue failed (${input.eventEnum} subject=${input.subjectId}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Names who is behind an outbound event: `data.user` is the workspace member
   * the event belongs to, and `data.agent` is the AI voice agent when one
   * placed the call. Events tied to an agent call also carry the caller's own
   * correlation id at `data.externalId`.
   *
   * Every event that names a call also carries `data.call`: the call's full
   * detail — notes, transcript, recording, AI analysis — as it stands when the
   * event is queued.
   *
   * Meeting, callback and recording events all expose their source `callId`, so
   * one central lookup covers the entire fan-out instead of relying on each
   * producer to remember the agent, the metadata and the call. A producer that
   * already resolved the user, agent or external id keeps its own, richer
   * value; a producer's `data.call` is only the fallback, since the central
   * detail is a superset of it.
   *
   * Every lookup here is best-effort and isolated: one that fails leaves its
   * field off the payload rather than dropping the event, because the delivery
   * rows — and the retries behind them — matter more than the annotation.
   */
  private async withActors(
    ctx: OwnershipContext,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const [user, agentCall, call] = await Promise.all([
      this.resolveUser(ctx, data),
      this.resolveAgentCall(ctx, data),
      this.resolveCallDetail(ctx, data),
    ]);

    const enriched = { ...data };
    if (user) enriched.user = user;
    if (call) enriched.call = call;

    if (agentCall) {
      if (
        typeof enriched.externalId !== "string" ||
        !enriched.externalId.trim()
      ) {
        const externalId = voiceAgentExternalId(agentCall.metadata);
        if (externalId) enriched.externalId = externalId;
      }
      if (!enriched.agent && agentCall.agentId) {
        const agent = await this.resolveAgentRef(ctx, agentCall.agentId);
        if (agent) enriched.agent = agent;
      }
    }

    return enriched;
  }

  /** The workspace member the event belongs to, with their primary email. */
  private async resolveUser(
    ctx: OwnershipContext,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown> | undefined> {
    if (data.user) return undefined;
    try {
      const user = (await this.users.findById(
        ctx.userId,
      )) as UserWithEmails | null;
      return userRef(user, primaryEmailOf(user));
    } catch (err) {
      // An event with no actor is still worth delivering.
      this.logger.warn(
        `Could not resolve event actor ${ctx.userId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return undefined;
    }
  }

  /**
   * The agent call behind this event, when the event names a call AND that call
   * belongs to the caller's workspace. The ownership check is what keeps one
   * workspace's correlation ids and agent names out of another's webhooks.
   */
  private async resolveAgentCall(
    ctx: OwnershipContext,
    data: Record<string, unknown>,
  ): Promise<AiVoiceAgentCall | null> {
    const callId = typeof data.callId === "string" ? data.callId : null;
    if (!callId) return null;

    try {
      const agentCall = await this.agentCalls.findByCallId(callId);
      if (!agentCall) return null;

      const owned = ctx.organizationId
        ? agentCall.organizationId === ctx.organizationId
        : agentCall.organizationId === null && agentCall.userId === ctx.userId;
      return owned ? agentCall : null;
    } catch (err) {
      this.logger.warn(
        `Could not resolve the agent call behind call ${callId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  /**
   * The full detail of the call this event names. The read is scoped to the
   * caller's workspace, so a call id from anywhere else resolves to nothing
   * rather than to another workspace's transcript.
   */
  private async resolveCallDetail(
    ctx: OwnershipContext,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown> | undefined> {
    const callId = typeof data.callId === "string" ? data.callId : null;
    if (!callId) return undefined;

    try {
      const call = await this.calls.findEventDetailForOwner(ctx, callId);
      return call ? buildCallDetailData(call) : undefined;
    } catch (err) {
      this.logger.warn(
        `Could not resolve the detail of call ${callId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return undefined;
    }
  }

  /** The agent's public reference, read through the workspace-checked lookup. */
  private async resolveAgentRef(
    ctx: OwnershipContext,
    agentId: string,
  ): Promise<Record<string, unknown> | undefined> {
    try {
      return voiceAgentRef(
        await this.voiceAgents.findRefForOwner(ctx, agentId),
      );
    } catch (err) {
      this.logger.warn(
        `Could not resolve voice agent ${agentId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return undefined;
    }
  }
}
