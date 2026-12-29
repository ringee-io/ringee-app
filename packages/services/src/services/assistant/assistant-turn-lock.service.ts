import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { RealtimeBusService, RedisService } from "@ringee/platform";
import { errorKind } from "../error-kind.util";

/** How long a turn holds its conversation without renewing: a crash frees it. */
const LEASE_SECONDS = 45;
const RENEW_MS = 10_000;
/** Two renewals in a row did not land: time to stop, with lease to spare. */
const RENEWED_LIMIT_MS = 2.5 * RENEW_MS;
const STOP_CHANNEL = "ringee:realtime:assistant-stop:v1";
/** A stop is remembered for longer than any turn can last. */
const STOP_TTL_MS = 5 * 60_000;
/** How long a stop waits for the turn to let go. */
const STOP_WAIT_MS = 10_000;
const STOP_POLL_MS = 150;

/** Why a turn's signal aborted: the person stopped it, or the server did. */
export const TURN_STOPPED = "stopped";
export const TURN_INTERRUPTED = "interrupted";

const leaseKey = (conversationId: string) =>
  `ringee:assistant:turn:${conversationId}`;
const stopKey = (turnId: string) => `ringee:assistant:stop:${turnId}`;

export interface HeldTurn {
  signal: AbortSignal;
  /** Read between steps: a stop reaches a turn even if the broadcast did not. */
  stopRequested(): Promise<boolean>;
  release(): Promise<void>;
}

/**
 * One turn at a time per conversation, on any API instance, and a way to stop
 * it from any other. Redis decides both; without it no turn starts.
 */
@Injectable()
export class AssistantTurnLockService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssistantTurnLockService.name);
  private readonly running = new Map<string, AbortController>();
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly bus: RealtimeBusService,
  ) {}

  onModuleInit(): void {
    void this.bus
      .subscribe(STOP_CHANNEL, (payload) => {
        const turnId = (payload as { turnId?: unknown } | null)?.turnId;
        if (typeof turnId === "string")
          this.running.get(turnId)?.abort(TURN_STOPPED);
      })
      .then((unsubscribe) => {
        this.unsubscribe = unsubscribe;
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Assistant stops arrive between steps only (${errorKind(error)})`,
        );
      });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  /** Null when the conversation already has a turn running. */
  async acquire(
    conversationId: string,
    turnId: string,
  ): Promise<HeldTurn | null> {
    const key = leaseKey(conversationId);
    let renewedAt = Date.now();
    if (!(await this.redis.setIfAbsent(key, turnId, LEASE_SECONDS)))
      return null;

    const controller = new AbortController();
    this.running.set(turnId, controller);
    const renewal = setInterval(() => {
      const askedAt = Date.now();
      // Redis is away or the process slept: the lease runs out on its own, and
      // two turns must not write together.
      if (askedAt - renewedAt > RENEWED_LIMIT_MS)
        controller.abort(TURN_INTERRUPTED);
      void this.redis
        .renewLease(key, turnId, LEASE_SECONDS)
        .then((held) => {
          if (held) renewedAt = askedAt;
          // Somebody else holds it now.
          else controller.abort(TURN_INTERRUPTED);
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not renew assistant turn ${turnId} (${errorKind(error)})`,
          ),
        );
    }, RENEW_MS);
    renewal.unref?.();

    return {
      signal: controller.signal,
      stopRequested: async () => {
        if (controller.signal.aborted) return true;
        if ((await this.redis.getRaw(stopKey(turnId))) === null) return false;
        controller.abort(TURN_STOPPED);
        return true;
      },
      release: async () => {
        clearInterval(renewal);
        this.running.delete(turnId);
        await this.redis
          .compareAndSwap(key, turnId, null)
          .catch((error: unknown) =>
            this.logger.warn(
              `Assistant turn ${turnId} frees itself in ${LEASE_SECONDS}s (${errorKind(error)})`,
            ),
          );
      },
    };
  }

  /** The process is going away: every turn it runs ends here, accounted for. */
  interruptAll(): void {
    for (const controller of this.running.values())
      controller.abort(TURN_INTERRUPTED);
  }

  async isWorking(conversationId: string): Promise<boolean> {
    return (await this.redis.getRaw(leaseKey(conversationId))) !== null;
  }

  /**
   * Stops the conversation's turn and waits until it has let go, so the next
   * message can start at once. False when it is still finishing a step.
   */
  async stop(conversationId: string): Promise<boolean> {
    const turnId = await this.redis.getRaw(leaseKey(conversationId));
    if (!turnId) return true;
    await this.redis.set(stopKey(turnId), "1", STOP_TTL_MS);
    this.running.get(turnId)?.abort(TURN_STOPPED);
    await this.bus.publish(STOP_CHANNEL, { turnId });

    const deadline = Date.now() + STOP_WAIT_MS;
    while (Date.now() < deadline) {
      if ((await this.redis.getRaw(leaseKey(conversationId))) !== turnId)
        return true;
      await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
    }
    return false;
  }
}
