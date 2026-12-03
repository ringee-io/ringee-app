import { Injectable } from "@nestjs/common";
import { Calendar, CalendarExternalEvent, Prisma } from "@prisma/client";
import {
  OwnershipContext,
  buildOwnershipData,
  buildOwnershipFilter,
} from "@ringee/platform";
import { PrismaService } from "../prisma.service";
import { workspaceOwnershipSql } from "./workspace-scope";

export interface CalendarCreateData {
  name: string;
  timezone: string;
  isDefault?: boolean;
  calendarIntegrationId?: string | null;
  externalCalendarId?: string | null;
}

export interface CalendarUpdateData {
  name?: string;
  timezone?: string;
  archivedAt?: Date | null;
  calendarIntegrationId?: string | null;
  externalCalendarId?: string | null;
}

/** The workspace's global calendar plus its additional ones. */
@Injectable()
export class CalendarRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Internal worker inventory, paged across workspaces; each item rebuilds its own scope.
   * A calendar repointed away from Google still has meetings whose events
   * live in the account recorded on them: those keep synchronizing, while
   * imports follow only the current connection (`refreshExternalEvents`). */
  listGoogleConnected(afterId?: string, take = 50): Promise<Calendar[]> {
    const google = { isActive: true, provider: "google" as const };
    return this.prisma.calendar.findMany({
      where: {
        OR: [
          { integration: google },
          { meetings: { some: { externalIntegration: google } } },
        ],
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take,
    });
  }

  async replaceExternalEvents(
    ctx: OwnershipContext,
    calendar: Calendar,
    target: { integrationId: string; externalCalendarId: string },
    range: { start: Date; end: Date; requestedAt: Date },
    events: Array<
      Omit<
        CalendarExternalEvent,
        | "id"
        | "calendarId"
        | "integrationId"
        | "externalCalendarId"
        | "syncedAt"
      >
    >,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockWorkspace(tx, ctx);
      const current = await tx.calendar.findFirst({
        where: {
          id: calendar.id,
          ...buildOwnershipFilter(ctx),
          updatedAt: calendar.updatedAt,
          archivedAt: null,
        },
      });
      const integration = await tx.calendarIntegration.findFirst({
        where: {
          id: target.integrationId,
          ...buildOwnershipFilter(ctx),
          isActive: true,
          provider: "google",
        },
      });
      if (
        !current ||
        !integration ||
        current.calendarIntegrationId !== integration.id ||
        (current.externalCalendarId ?? integration.calendarId ?? "primary") !==
          target.externalCalendarId
      )
        return false;

      const snapshot = await tx.calendarExternalSnapshot.findUnique({
        where: { calendarId: calendar.id },
      });
      if (snapshot && snapshot.requestedAt >= range.requestedAt) return false;

      const previous = events.length
        ? await tx.calendarExternalEvent.findMany({
            where: {
              calendarId: calendar.id,
              ...target,
              externalEventId: {
                in: events.map((event) => event.externalEventId),
              },
            },
            select: { id: true, externalEventId: true },
          })
        : [];
      const ids = new Map(
        previous.map((event) => [event.externalEventId, event.id]),
      );

      // Publish a complete range atomically with bookings. A slower response
      // may replace only rows older than its own request, never a newer snapshot.
      await tx.calendarExternalEvent.deleteMany({
        where: {
          calendarId: calendar.id,
          integrationId: integration.id,
          externalCalendarId: target.externalCalendarId,
          OR: [
            { start: { lt: range.end }, end: { gt: range.start } },
            {
              externalEventId: {
                in: events.map((event) => event.externalEventId),
              },
            },
          ],
          syncedAt: { lte: range.requestedAt },
        },
      });
      if (events.length)
        await tx.calendarExternalEvent.createMany({
          data: events.map((event) => ({
            id: ids.get(event.externalEventId),
            ...event,
            calendarId: calendar.id,
            ...target,
            syncedAt: range.requestedAt,
          })),
          skipDuplicates: true,
        });
      await tx.calendarExternalSnapshot.upsert({
        where: { calendarId: calendar.id },
        create: { calendarId: calendar.id, requestedAt: range.requestedAt },
        update: { requestedAt: range.requestedAt },
      });
      return true;
    });
  }

  findExternalEvents(
    ctx: OwnershipContext,
    scope: { calendarId: string; isDefault: boolean },
    start: Date,
    end: Date,
    onlyBusy = false,
  ): Promise<CalendarExternalEvent[]> {
    return this.prisma.$queryRaw<CalendarExternalEvent[]>`
      SELECT e.* ${externalCalendarEventsSql(ctx, scope, start, end, onlyBusy)}
      ORDER BY e."start", e."id"
    `;
  }

  list(
    ctx: OwnershipContext,
    options?: { includeArchived?: boolean },
  ): Promise<Calendar[]> {
    return this.prisma.calendar.findMany({
      where: {
        ...buildOwnershipFilter(ctx),
        ...(options?.includeArchived ? {} : { archivedAt: null }),
      },
      // The global calendar first, then the rest oldest-first, so the list reads
      // the same everywhere it is rendered or offered.
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });
  }

  /** Scoped by workspace: an id from another tenant reads as "not found". */
  findByIdForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<Calendar | null> {
    return this.prisma.calendar.findFirst({
      where: { id, ...buildOwnershipFilter(ctx) },
    });
  }

  findDefault(ctx: OwnershipContext): Promise<Calendar | null> {
    return this.prisma.calendar.findFirst({
      where: { ...buildOwnershipFilter(ctx), isDefault: true },
    });
  }

  /**
   * The workspace's global calendar, created on first use.
   *
   * Workspaces that existed before multiple calendars were introduced had their
   * row created by the migration; this covers the ones created since, and any
   * the migration could not see because they had no calendar data yet. The
   * workspace row lock is what keeps two concurrent first uses from producing
   * two global calendars — the same serialization the availability replace and
   * the protected booking use.
   */
  async ensureDefault(
    ctx: OwnershipContext,
    defaults: { name: string; timezone: string },
  ): Promise<Calendar> {
    const existing = await this.findDefault(ctx);
    if (existing) return existing;

    return this.prisma.$transaction(async (tx) => {
      await lockWorkspace(tx, ctx);
      const current = await tx.calendar.findFirst({
        where: { ...buildOwnershipFilter(ctx), isDefault: true },
      });
      if (current) return current;
      return tx.calendar.create({
        data: {
          ...buildOwnershipData(ctx),
          name: defaults.name,
          timezone: defaults.timezone,
          isDefault: true,
        },
      });
    });
  }

  create(ctx: OwnershipContext, data: CalendarCreateData): Promise<Calendar> {
    return this.prisma.calendar.create({
      data: {
        ...buildOwnershipData(ctx),
        name: data.name,
        timezone: data.timezone,
        isDefault: data.isDefault ?? false,
        calendarIntegrationId: data.calendarIntegrationId ?? null,
        externalCalendarId: data.externalCalendarId ?? null,
      },
    });
  }

  /**
   * Scoped update: returns null when the id is not this workspace's. Under
   * the workspace lock, like the booking it can invalidate: a repoint or an
   * archive waits for a booking's capacity check, or lands before it and moves
   * the `updatedAt` that check expects — never between its calendar read and
   * its external-event read (CAL-005).
   */
  async update(
    ctx: OwnershipContext,
    id: string,
    data: CalendarUpdateData,
  ): Promise<Calendar | null> {
    return this.prisma.$transaction(async (tx) => {
      await lockWorkspace(tx, ctx);
      const { count } = await tx.calendar.updateMany({
        where: { id, ...buildOwnershipFilter(ctx) },
        data,
      });
      if (count === 0) return null;
      return tx.calendar.findFirst({
        where: { id, ...buildOwnershipFilter(ctx) },
      });
    });
  }

  /** How many agents point at each calendar, for the management screen. */
  async countAgentsByCalendar(
    ctx: OwnershipContext,
  ): Promise<Map<string, number>> {
    const rows = await this.prisma.aiVoiceAgent.groupBy({
      by: ["calendarId"],
      where: {
        ...buildOwnershipFilter(ctx),
        deletedAt: null,
        calendarId: { not: null },
      },
      _count: { _all: true },
    });
    return new Map(
      rows
        .filter((row) => row.calendarId)
        .map((row) => [row.calendarId!, row._count._all]),
    );
  }

  /** The agents that would lose their calendar if this one were archived. */
  listAgentsUsingCalendar(
    ctx: OwnershipContext,
    calendarId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    return this.prisma.aiVoiceAgent.findMany({
      where: { ...buildOwnershipFilter(ctx), calendarId, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
  }
}

/** Shared by the picker and the locked booking check. Imported events are
 * reservations, including in windows with unlimited Ringee capacity. Events
 * exported by this same calendar already have their own Meeting reservation. */
export function externalCalendarEventsSql(
  ctx: OwnershipContext,
  scope: { calendarId: string; isDefault: boolean },
  start: Date,
  end: Date,
  onlyBusy = true,
): Prisma.Sql {
  return Prisma.sql`
    FROM "CalendarExternalEvent" e
    JOIN "Calendar" c ON c."id" = e."calendarId"
    JOIN "CalendarIntegration" i ON i."id" = e."integrationId"
    WHERE c."id" = ${scope.calendarId}::uuid
      AND ${workspaceOwnershipSql(ctx, "c")}
      AND ${workspaceOwnershipSql(ctx, "i")}
      AND i."isActive" = true AND i."provider" = 'google'
      AND c."calendarIntegrationId" = i."id"
      AND COALESCE(c."externalCalendarId", i."calendarId", 'primary') = e."externalCalendarId"
      AND e."start" < (${end}::timestamptz AT TIME ZONE 'UTC')
      AND e."end" > (${start}::timestamptz AT TIME ZONE 'UTC')
      ${onlyBusy ? Prisma.sql`AND e."blocksTime" = true` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM "Meeting" m
        WHERE ${workspaceOwnershipSql(ctx, "m")}
          AND (m."calendarId" = c."id" ${scope.isDefault ? Prisma.sql`OR m."calendarId" IS NULL` : Prisma.empty})
          AND m."status" IN ('scheduled', 'rescheduled')
          AND m."scheduledAt" = e."start"
          AND m."scheduledAt" + m."duration" * INTERVAL '1 minute' = e."end"
          AND (
            (m."externalEventId" = e."externalEventId"
              AND m."externalCalendarIntegrationId" = e."integrationId"
              AND m."externalCalendarTargetId" = e."externalCalendarId")
            OR e."externalEventId" = 'ringee' || replace(m."id"::text, '-', '')
          )
      )
  `;
}

/**
 * Serializes writes that must produce one row per workspace. Shared by the
 * global-calendar creation here and by the availability replace, so both take
 * the same lock and cannot interleave.
 */
export async function lockWorkspace(
  tx: Prisma.TransactionClient,
  ctx: OwnershipContext,
): Promise<void> {
  if (ctx.organizationId) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "Organization"
      WHERE "id" = ${ctx.organizationId}::uuid
      FOR UPDATE
    `;
  } else {
    await tx.$queryRaw`
      SELECT "id"
      FROM "User"
      WHERE "id" = ${ctx.userId}::uuid
      FOR UPDATE
    `;
  }
}
