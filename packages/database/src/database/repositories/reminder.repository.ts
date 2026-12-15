import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import {
  CallbackStatus,
  MeetingStatus,
  Reminder,
  ReminderStatus,
  ReminderSubjectType,
  Prisma,
} from "@prisma/client";
import { workspaceOwnershipSql } from "./workspace-scope";

export interface ReminderOwnerScope {
  userId: string;
  organizationId?: string | null;
}

export interface ReminderUpsertInput {
  userId: string;
  organizationId?: string | null;
  subjectType: ReminderSubjectType;
  subjectId: string;
  fireAt: Date;
  channels: string[];
  dedupeKey: string;
}

export interface ReminderRescheduleInput extends ReminderOwnerScope {
  subjectType: "callback" | "meeting";
  subjectId: string;
  scheduledAt: Date;
}

type ReminderTiming = Pick<
  ReminderUpsertInput,
  "fireAt" | "channels" | "dedupeKey"
>;

@Injectable()
export class ReminderRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Idempotent schedule. If a reminder with the same dedupeKey already exists
   * and is still actionable (pending/snoozed), update its fireAt/channels.
   * If it was sent/failed/cancelled, leave it alone — we don't resurrect a
   * past delivery.
   */
  async upsertPending(input: ReminderUpsertInput): Promise<Reminder | null> {
    if (input.fireAt.getTime() <= Date.now()) {
      // Backfill / past-event safety: never schedule a reminder for an event
      // whose fire time has already passed.
      return null;
    }

    const existing = await this.prisma.reminder.findUnique({
      where: { dedupeKey: input.dedupeKey },
    });

    if (existing) {
      if (
        existing.status === ReminderStatus.sent ||
        existing.status === ReminderStatus.failed ||
        existing.status === ReminderStatus.cancelled
      ) {
        return existing;
      }
      return this.prisma.reminder.update({
        where: { id: existing.id },
        data: {
          fireAt: input.fireAt,
          channels: input.channels,
          status: ReminderStatus.pending,
          snoozedUntil: null,
        },
      });
    }

    return this.prisma.reminder.create({
      data: {
        userId: input.userId,
        organizationId: input.organizationId ?? null,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        fireAt: input.fireAt,
        channels: input.channels,
        dedupeKey: input.dedupeKey,
      },
    });
  }

  /**
   * Apply the new schedule to this subject's notifications. A move can
   * reuse an offset that was previously cancelled. Delivered reminders and
   * failed delivery records stay terminal.
   */
  async rescheduleForSubject(
    input: ReminderRescheduleInput,
    reminders: readonly ReminderTiming[],
  ): Promise<Reminder[]> {
    const scope = {
      userId: input.userId,
      organizationId: input.organizationId ?? null,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
    };
    const callback = input.subjectType === ReminderSubjectType.callback;
    const table = callback ? Prisma.sql`"CallbackTask"` : Prisma.sql`"Meeting"`;
    const activeStatuses = callback
      ? [
          CallbackStatus.scheduled,
          CallbackStatus.due,
          CallbackStatus.in_progress,
        ]
      : [MeetingStatus.scheduled, MeetingStatus.rescheduled];

    return this.prisma.$transaction(async (tx) => {
      // Serialize this projection with changes to the parent. A delayed
      // reschedule must never re-arm reminders for a stale or cancelled slot.
      const [current] = await tx.$queryRaw<{ id: string }[]>`
        SELECT s."id" FROM ${table} s
        WHERE s."id" = ${scope.subjectId}::uuid
          AND ${workspaceOwnershipSql(scope, "s")}
          AND s."userId" = ${scope.userId}::uuid
          AND s."scheduledAt" = (${input.scheduledAt}::timestamptz AT TIME ZONE 'UTC')
          AND s."status"::text = ANY(${activeStatuses}::text[])
        FOR UPDATE
      `;
      if (!current) return [];

      const now = Date.now();
      const future = reminders.filter(({ fireAt }) => fireAt.getTime() > now);
      await tx.reminder.updateMany({
        where: {
          ...scope,
          dedupeKey: { notIn: future.map(({ dedupeKey }) => dedupeKey) },
          status: { in: [ReminderStatus.pending, ReminderStatus.snoozed] },
        },
        data: { status: ReminderStatus.cancelled },
      });

      const updated: Reminder[] = [];
      const missing: ReminderUpsertInput[] = [];
      for (const { dedupeKey, fireAt, channels } of future) {
        const [reminder] = await tx.reminder.updateManyAndReturn({
          where: {
            ...scope,
            dedupeKey,
            status: {
              in: [
                ReminderStatus.pending,
                ReminderStatus.snoozed,
                ReminderStatus.cancelled,
              ],
            },
          },
          data: {
            fireAt,
            channels,
            status: ReminderStatus.pending,
            snoozedUntil: null,
          },
        });
        if (reminder) updated.push(reminder);
        else missing.push({ ...scope, dedupeKey, fireAt, channels });
      }
      if (!missing.length) return updated;
      const created = await tx.reminder.createManyAndReturn({
        data: missing,
        skipDuplicates: true,
      });
      return [...updated, ...created];
    });
  }

  async findById(id: string): Promise<Reminder | null> {
    return this.prisma.reminder.findUnique({ where: { id } });
  }

  async findDuePending(limit = 50): Promise<Reminder[]> {
    return this.prisma.reminder.findMany({
      where: {
        status: ReminderStatus.pending,
        fireAt: { lte: new Date() },
      },
      orderBy: { fireAt: "asc" },
      take: limit,
    });
  }

  /**
   * Complete the reminder as the worker read it. The write is fenced on that
   * read's `fireAt`: a reminder moved or snoozed during delivery keeps its
   * new time, and the stale completion changes nothing (`false`).
   */
  async markSent(read: Pick<Reminder, "id" | "fireAt">): Promise<boolean> {
    const { count } = await this.prisma.reminder.updateMany({
      where: { id: read.id, fireAt: read.fireAt },
      data: { status: ReminderStatus.sent, sentAt: new Date() },
    });
    return count > 0;
  }

  /** Fenced like {@link markSent}. */
  async markFailed(
    read: Pick<Reminder, "id" | "fireAt">,
    error: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.reminder.updateMany({
      where: { id: read.id, fireAt: read.fireAt },
      data: {
        status: ReminderStatus.failed,
        attemptCount: { increment: 1 },
        lastError: error.slice(0, 1000),
      },
    });
    return count > 0;
  }

  async incrementAttempt(id: string): Promise<Reminder> {
    return this.prisma.reminder.update({
      where: { id },
      data: { attemptCount: { increment: 1 } },
    });
  }

  async snooze(id: string, until: Date): Promise<Reminder> {
    return this.prisma.reminder.update({
      where: { id },
      data: {
        status: ReminderStatus.snoozed,
        snoozedUntil: until,
        fireAt: until,
      },
    });
  }

  async unsnoozeDue(): Promise<number> {
    const result = await this.prisma.reminder.updateMany({
      where: {
        status: ReminderStatus.snoozed,
        snoozedUntil: { lte: new Date() },
      },
      data: { status: ReminderStatus.pending },
    });
    return result.count;
  }

  /**
   * Cancel every actionable reminder belonging to a subject. Used when the
   * underlying callback/meeting is cancelled or completed.
   */
  async cancelForSubject(
    subjectType: ReminderSubjectType,
    subjectId: string,
  ): Promise<number> {
    const result = await this.prisma.reminder.updateMany({
      where: {
        subjectType,
        subjectId,
        status: { in: [ReminderStatus.pending, ReminderStatus.snoozed] },
      },
      data: { status: ReminderStatus.cancelled },
    });
    return result.count;
  }

  async listUpcomingForOwner(
    owner: ReminderOwnerScope,
    options?: {
      subjectType?: ReminderSubjectType;
      page?: number;
      limit?: number;
    },
  ): Promise<{
    data: Reminder[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const { subjectType, page = 1, limit = 20 } = options || {};

    const where: Prisma.ReminderWhereInput = {
      ...(owner.organizationId
        ? { organizationId: owner.organizationId }
        : { userId: owner.userId, organizationId: null }),
      ...(subjectType ? { subjectType } : {}),
      status: { in: [ReminderStatus.pending, ReminderStatus.snoozed] },
    };

    const total = await this.prisma.reminder.count({ where });
    const data = await this.prisma.reminder.findMany({
      where,
      orderBy: { fireAt: "asc" },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }
}
