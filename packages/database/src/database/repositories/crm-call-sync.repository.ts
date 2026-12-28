import { Injectable } from "@nestjs/common";
import {
  CrmCallSync,
  CrmProviderType,
  CrmRecordType,
  CrmSyncStatus,
  Prisma,
} from "@prisma/client";
import { PrismaService } from "../prisma.service";

@Injectable()
export class CrmCallSyncRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByConnectionCall(
    connectionId: string,
    callId: string,
  ): Promise<CrmCallSync | null> {
    return this.prisma.crmCallSync.findUnique({
      where: { connectionId_callId: { connectionId, callId } },
    });
  }

  findById(id: string): Promise<CrmCallSync | null> {
    return this.prisma.crmCallSync.findUnique({ where: { id } });
  }

  async upsertPending(input: {
    connectionId: string;
    provider: CrmProviderType;
    callId: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    needsResolution?: string;
  }): Promise<CrmCallSync> {
    // A hangup and disposition can both try to create the first snapshot.
    // On conflict the caller gets the existing row to merge any disposition.
    const [created] = await this.prisma.crmCallSync.createManyAndReturn({
      skipDuplicates: true,
      data: [
        {
          connectionId: input.connectionId,
          provider: input.provider,
          callId: input.callId,
          idempotencyKey: input.idempotencyKey,
          payloadSnapshot: input.payload as Prisma.InputJsonValue,
          status: input.needsResolution ? "needs_resolution" : "pending",
          lastError: input.needsResolution ?? null,
        },
      ],
    });
    return (
      created ??
      this.prisma.crmCallSync.findUniqueOrThrow({
        where: {
          connectionId_callId: {
            connectionId: input.connectionId,
            callId: input.callId,
          },
        },
      })
    );
  }

  async mergeSnapshot(
    id: string,
    patch: Record<string, unknown>,
    statuses: CrmSyncStatus[],
    options: {
      nextStatus?: CrmSyncStatus;
      afterMerge?: (
        sync: CrmCallSync,
        tx: Prisma.TransactionClient,
      ) => Promise<void>;
    } = {},
  ): Promise<CrmCallSync | null> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the same row that the worker claims before reading the snapshot.
      const [sync] = await tx.crmCallSync.updateManyAndReturn({
        where: { id, status: { in: statuses } },
        data: { updatedAt: new Date() },
      });
      if (!sync) return null;
      const updated = await tx.crmCallSync.update({
        where: { id },
        data: {
          payloadSnapshot: {
            ...(sync.payloadSnapshot as Prisma.JsonObject),
            ...patch,
          } as Prisma.InputJsonObject,
          status: options.nextStatus,
          ...(options.nextStatus === "pending" ? { lastError: null } : {}),
        },
      });
      await options.afterMerge?.(updated, tx);
      return updated;
    });
  }

  markInProgress(id: string): Promise<CrmCallSync> {
    return this.prisma.crmCallSync.update({
      where: { id },
      data: {
        status: "in_progress",
        attemptCount: { increment: 1 },
      },
    });
  }

  async markDone(
    id: string,
    data: {
      externalActivityId?: string | null;
      externalRecordId?: string | null;
      externalRecordType?: CrmRecordType | null;
      externalAccountId: string;
      dispositionRevision?: string;
    },
  ): Promise<CrmCallSync> {
    const update = {
      where: { id },
      data: {
        status: "done" as const,
        externalActivityId: data.externalActivityId ?? null,
        externalRecordId: data.externalRecordId ?? null,
        externalRecordType: data.externalRecordType ?? null,
        lastError: null,
        nextAttemptAt: null,
      },
    };
    return this.prisma.$transaction(async (tx) => {
      const sync = await tx.crmCallSync.update(update);
      return tx.crmCallSync.update({
        where: { id },
        data: {
          payloadSnapshot: {
            ...(sync.payloadSnapshot as Prisma.InputJsonObject),
            loggedExternalAccountId: data.externalAccountId,
            deliveredDispositionRevision: data.dispositionRevision ?? null,
          },
        },
      });
    });
  }

  scheduleRetry(
    id: string,
    nextAttemptAt: Date,
    error: string,
  ): Promise<CrmCallSync> {
    return this.prisma.crmCallSync.update({
      where: { id },
      data: { status: "pending", nextAttemptAt, lastError: error },
    });
  }

  markStatus(
    id: string,
    status: CrmSyncStatus,
    error?: string | null,
  ): Promise<CrmCallSync> {
    return this.prisma.crmCallSync.update({
      where: { id },
      data: { status, lastError: error ?? null },
    });
  }

  listByCall(callId: string): Promise<CrmCallSync[]> {
    return this.prisma.crmCallSync.findMany({ where: { callId } });
  }

  listByConnection(
    connectionId: string,
    opts: { status?: CrmSyncStatus[]; limit?: number } = {},
  ): Promise<CrmCallSync[]> {
    return this.prisma.crmCallSync.findMany({
      where: {
        connectionId,
        ...(opts.status ? { status: { in: opts.status } } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: opts.limit ?? 50,
    });
  }

  countByConnection(
    connectionId: string,
  ): Promise<Record<CrmSyncStatus, number>> {
    return this.prisma.crmCallSync
      .groupBy({
        by: ["status"],
        where: { connectionId },
        _count: { _all: true },
      })
      .then((rows) => {
        const base = {
          pending: 0,
          in_progress: 0,
          done: 0,
          failed: 0,
          skipped: 0,
          needs_resolution: 0,
        } as Record<CrmSyncStatus, number>;
        for (const r of rows) base[r.status as CrmSyncStatus] = r._count._all;
        return base;
      });
  }
}
