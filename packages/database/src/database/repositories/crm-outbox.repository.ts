import { Injectable } from "@nestjs/common";
import {
  CrmOutboxEvent,
  CrmOutboxStatus,
  CrmProviderType,
  Prisma,
} from "@prisma/client";
import { PrismaService } from "../prisma.service";

/**
 * How long a claimed event stays "leased" to the draining worker. If the worker
 * crashes or the drain activity is killed (the crmDrain workflow runs with an
 * 8-minute startToCloseTimeout and no retries) before the event reaches a
 * terminal state, the lease lapses and the next drain reclaims it — instead of
 * orphaning it in `in_progress` forever. Kept comfortably above the activity's
 * worst-case runtime so a drain that is still running never has its own
 * in-flight events stolen out from under it.
 */
const CLAIM_LEASE_MS = 10 * 60 * 1000;

@Injectable()
export class CrmOutboxRepository {
  constructor(private readonly prisma: PrismaService) {}

  async enqueue(
    input: {
      connectionId: string | null;
      provider: CrmProviderType;
      kind: string;
      subjectId?: string | null;
      payload: Record<string, unknown>;
      dedupeKey: string;
      nextAttemptAt?: Date;
    },
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<CrmOutboxEvent> {
    const dedupeKey = input.dedupeKey;
    const data = {
      payload: input.payload as Prisma.InputJsonValue,
      nextAttemptAt: input.nextAttemptAt ?? new Date(),
      status: "pending" as const,
    };
    const [created] = await tx.crmOutboxEvent.createManyAndReturn({
      data: [{ ...input, ...data }],
      skipDuplicates: true,
    });
    if (created) return created;
    // A producer can update a pending snapshot without reopening another worker's lease.
    const [updated] = await tx.crmOutboxEvent.updateManyAndReturn({
      where: { dedupeKey, status: { in: ["pending", "failed"] } },
      data: { ...data, lastError: null },
    });
    return (
      updated ?? tx.crmOutboxEvent.findUniqueOrThrow({ where: { dedupeKey } })
    );
  }

  async enqueueOnce(
    events: Array<{
      connectionId: string;
      provider: CrmProviderType;
      kind: string;
      payload: Prisma.InputJsonObject;
      dedupeKey: string;
    }>,
  ): Promise<void> {
    if (events.length)
      await this.prisma.crmOutboxEvent.createMany({
        data: events,
        skipDuplicates: true,
      });
  }

  async claimDueBatch(now: Date, batchSize: number): Promise<CrmOutboxEvent[]> {
    // Due = freshly `pending`, OR `in_progress` whose lease has already expired
    // (the worker that claimed them died/timed-out before completing). Reclaiming
    // the latter is what stops a crashed or killed drain from stranding events in
    // `in_progress` permanently — the previous query only ever looked at
    // `pending`, so any orphaned event was lost forever.
    const due = await this.prisma.crmOutboxEvent.findMany({
      where: {
        status: { in: ["pending", "in_progress"] },
        nextAttemptAt: { lte: now },
      },
      orderBy: { nextAttemptAt: "asc" },
      take: batchSize,
      select: { id: true },
    });
    if (due.length === 0) return [];
    const ids = due.map((d) => d.id);
    // Re-assert the same due-window in the claim so a concurrent drainer can't
    // double-claim: the update pushes `nextAttemptAt` a full lease into the
    // future, taking these rows out of the due window for everyone else.
    const claimed = await this.prisma.crmOutboxEvent.updateManyAndReturn({
      where: {
        id: { in: ids },
        status: { in: ["pending", "in_progress"] },
        nextAttemptAt: { lte: now },
      },
      data: {
        status: "in_progress",
        nextAttemptAt: new Date(now.getTime() + CLAIM_LEASE_MS),
      },
    });
    const byId = new Map(claimed.map((event) => [event.id, event]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  markSent(id: string): Promise<CrmOutboxEvent> {
    return this.prisma.crmOutboxEvent.update({
      where: { id },
      data: {
        status: "sent",
        processedAt: new Date(),
        lastError: null,
      },
    });
  }

  scheduleRetry(
    id: string,
    nextAttemptAt: Date,
    error: string,
  ): Promise<CrmOutboxEvent> {
    return this.prisma.crmOutboxEvent.update({
      where: { id },
      data: {
        status: "pending",
        nextAttemptAt,
        attemptCount: { increment: 1 },
        lastError: error,
      },
    });
  }

  defer(id: string, nextAttemptAt: Date): Promise<CrmOutboxEvent> {
    return this.prisma.crmOutboxEvent.update({
      where: { id },
      data: { status: "pending", nextAttemptAt },
    });
  }

  markFailed(id: string, error: string): Promise<CrmOutboxEvent> {
    return this.prisma.crmOutboxEvent.update({
      where: { id },
      data: {
        status: "failed",
        attemptCount: { increment: 1 },
        lastError: error,
      },
    });
  }

  countByStatus(status: CrmOutboxStatus): Promise<number> {
    return this.prisma.crmOutboxEvent.count({ where: { status } });
  }
}
