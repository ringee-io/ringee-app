import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { CalendarRepository, lockWorkspace } from "./calendar.repository";
import { CalendarIntegrationRepository } from "./calendar-integration.repository";
import { MeetingRepository } from "./meeting.repository";

// Explicit opt-in: this suite must never inherit the application's database.
const url = process.env.RINGEE_AUTOMATION_TEST_DATABASE_URL;
describe(
  "Google calendar snapshots and locked bookings (CAL-005)",
  { skip: !url },
  () => {
    const prisma = new PrismaClient({ datasourceUrl: url });
    const calendars = new CalendarRepository(prisma as never);
    const accounts = new CalendarIntegrationRepository(prisma as never);
    const meetings = new MeetingRepository(prisma as never);
    const userId = randomUUID();
    const otherUserId = randomUUID();
    const organizationId = randomUUID();
    const personal = { userId, organizationId: null };
    const organization = { userId, organizationId };
    const other = { userId: otherUserId, organizationId: null };
    let calendar: Awaited<ReturnType<typeof calendars.ensureDefault>>;
    let personalCalendar: typeof calendar;
    let otherCalendar: typeof calendar;
    let integrationId: string;
    let contactId: string;
    let clock = Date.now();
    const start = new Date("2099-01-05T09:00:00Z");
    const end = new Date("2099-01-05T11:00:00Z");
    const reservation = {
      externalEventId: "google-event",
      title: "[Google Calendar] Existing event",
      start: new Date("2099-01-05T09:15:00Z"),
      end: new Date("2099-01-05T10:15:00Z"),
      allDay: false,
      blocksTime: true,
      location: null,
      externalUrl: null,
    };
    const scope = () => ({ calendarId: calendar.id, isDefault: true });
    const snapshot = (rows = [reservation], requestedAt = new Date(++clock)) =>
      calendars.replaceExternalEvents(
        organization,
        calendar,
        { integrationId, externalCalendarId: "primary" },
        { start, end, requestedAt },
        rows,
      );
    const book = (at: string) =>
      meetings.createIfAvailable(
        organization,
        {
          contactId,
          calendarId: calendar.id,
          scheduledAt: new Date(at),
          duration: 30,
        },
        scope(),
        null,
      );

    before(async () => {
      await prisma.user.createMany({
        data: [{ id: userId }, { id: otherUserId }],
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          clerkId: `calendar-sync-${organizationId}`,
          name: "Calendar sync test",
        },
      });
      integrationId = (
        await accounts.connectAccount(organization, "google", {
          accessToken: "test-only",
          email: "calendar@example.com",
        })
      ).id;
      calendar = await calendars.ensureDefault(organization, {
        name: "Org",
        timezone: "UTC",
      });
      calendar = (await calendars.update(organization, calendar.id, {
        calendarIntegrationId: integrationId,
      }))!;
      personalCalendar = await calendars.ensureDefault(personal, {
        name: "Personal",
        timezone: "UTC",
      });
      otherCalendar = await calendars.ensureDefault(other, {
        name: "Other",
        timezone: "UTC",
      });
      contactId = (
        await prisma.contact.create({
          data: { userId, organizationId, phoneNumber: "+12025550123" },
        })
      ).id;
    });
    beforeEach(async () => {
      await prisma.meeting.deleteMany({ where: { userId } });
      await prisma.calendarExternalEvent.deleteMany({
        where: { calendarId: calendar.id },
      });
      await prisma.calendarExternalSnapshot.deleteMany({
        where: { calendarId: calendar.id },
      });
      await prisma.calendarAvailabilityRule.deleteMany({
        where: { calendarId: calendar.id },
      });
    });
    after(async () => {
      await prisma.meeting.deleteMany({ where: { userId } });
      await prisma.contact.deleteMany({ where: { userId } });
      await prisma.calendar.deleteMany({
        where: { userId: { in: [userId, otherUserId] } },
      });
      await prisma.calendarIntegration.deleteMany({ where: { userId } });
      await prisma.organization.delete({ where: { id: organizationId } });
      await prisma.user.deleteMany({
        where: { id: { in: [userId, otherUserId] } },
      });
      await prisma.$disconnect();
    });

    it("blocks partial overlaps in the commit transaction and accepts the adjacent free slot", async () => {
      assert.equal(await snapshot(), true);
      assert.equal(await book("2099-01-05T09:00:00Z"), null);
      assert.equal(await book("2099-01-05T10:00:00Z"), null);
      // The imported event ends at 10:15, exclusively: that minute is free.
      assert.ok(await book("2099-01-05T10:15:00Z"));
    });

    it("never imports a contact, meeting or voice execution, and isolates personal and organization scopes", async () => {
      await snapshot();
      assert.equal(await prisma.meeting.count({ where: { userId } }), 0);
      assert.equal(await prisma.contact.count({ where: { userId } }), 1);
      assert.equal(
        await prisma.meetingReminderExecution.count({ where: { userId } }),
        0,
      );
      for (const ctx of [personal, other]) {
        assert.deepEqual(
          await calendars.findExternalEvents(ctx, scope(), start, end),
          [],
        );
        assert.equal(
          await calendars.replaceExternalEvents(
            ctx,
            calendar,
            { integrationId, externalCalendarId: "primary" },
            { start, end, requestedAt: new Date(++clock) },
            [reservation],
          ),
          false,
        );
      }
      for (const row of [personalCalendar, otherCalendar])
        assert.deepEqual(
          await calendars.findExternalEvents(
            organization,
            { calendarId: row.id, isDefault: true },
            start,
            end,
          ),
          [],
        );
    });

    it("rejects a slower old snapshot even after the newer snapshot deleted every event", async () => {
      const older = new Date(++clock);
      const newer = new Date(++clock);
      await snapshot([], newer);
      assert.equal(await snapshot([reservation], older), false);
      assert.deepEqual(
        await calendars.findExternalEvents(organization, scope(), start, end),
        [],
      );
    });

    it("replaces moved and cancelled events without duplicates", async () => {
      await snapshot();
      const originalId = (
        await calendars.findExternalEvents(organization, scope(), start, end)
      )[0].id;
      await snapshot([
        {
          ...reservation,
          start: new Date("2099-01-05T10:00:00Z"),
          end: new Date("2099-01-05T10:30:00Z"),
        },
      ]);
      const rows = await calendars.findExternalEvents(
        organization,
        scope(),
        start,
        end,
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].id, originalId);
      assert.equal(rows[0].start.toISOString(), "2099-01-05T10:00:00.000Z");
      await snapshot([]);
      assert.deepEqual(
        await calendars.findExternalEvents(organization, scope(), start, end),
        [],
      );
    });

    it("moves an existing cached event into a smaller refreshed window instead of retaining its old time", async () => {
      await calendars.replaceExternalEvents(
        organization,
        calendar,
        { integrationId, externalCalendarId: "primary" },
        {
          start,
          end: new Date("2099-01-05T18:00:00Z"),
          requestedAt: new Date(++clock),
        },
        [
          {
            ...reservation,
            start: new Date("2099-01-05T15:00:00Z"),
            end: new Date("2099-01-05T15:30:00Z"),
          },
        ],
      );
      await snapshot();
      const events = await calendars.findExternalEvents(
        organization,
        scope(),
        start,
        end,
      );
      assert.equal(events.length, 1);
      assert.equal(
        events[0].start.toISOString(),
        reservation.start.toISOString(),
      );
      assert.equal(await book("2099-01-05T09:00:00Z"), null);
    });

    it("blocks busy imports even in unlimited windows", async () => {
      const rule = await prisma.calendarAvailabilityRule.create({
        data: {
          userId,
          organizationId,
          calendarId: calendar.id,
          daysOfWeek: [1],
          startMinute: 540,
          endMinute: 1080,
          capacity: null,
        },
      });
      await snapshot();
      assert.equal(
        await meetings.createIfAvailable(
          organization,
          {
            contactId,
            calendarId: calendar.id,
            scheduledAt: start,
            duration: 30,
          },
          scope(),
          rule.id,
        ),
        null,
      );
    });

    it("counts an exported reservation once and still serializes competing Ringee bookings", async () => {
      const ownId = randomUUID();
      await prisma.meeting.create({
        data: {
          id: ownId,
          userId,
          organizationId,
          contactId,
          calendarId: calendar.id,
          scheduledAt: start,
          duration: 30,
          externalEventId: "own-event",
          externalCalendarIntegrationId: integrationId,
          externalCalendarTargetId: "primary",
        },
      });
      await snapshot([
        {
          ...reservation,
          externalEventId: "own-event",
          start,
          end: new Date("2099-01-05T09:30:00Z"),
        },
      ]);
      assert.deepEqual(
        await calendars.findExternalEvents(organization, scope(), start, end),
        [],
      );
      const results = await Promise.all([
        book("2099-01-05T10:30:00Z"),
        book("2099-01-05T10:30:00Z"),
      ]);
      assert.equal(results.filter(Boolean).length, 1);
    });

    it("stops reserving time as soon as the account disconnects or its calendar is repointed", async () => {
      await snapshot();
      await accounts.deactivate(integrationId);
      assert.deepEqual(
        await calendars.findExternalEvents(organization, scope(), start, end),
        [],
      );
      await prisma.calendarIntegration.update({
        where: { id: integrationId },
        data: { isActive: true },
      });
      assert.equal(
        (await calendars.findExternalEvents(organization, scope(), start, end))
          .length,
        1,
      );
      await calendars.update(organization, calendar.id, {
        externalCalendarId: "another",
      });
      assert.deepEqual(
        await calendars.findExternalEvents(organization, scope(), start, end),
        [],
      );
      calendar = (await calendars.update(organization, calendar.id, {
        externalCalendarId: null,
      }))!;
    });

    it("accepts a Google move once, advances the schedule version and refuses a stale or pending local version", async () => {
      const meeting = await prisma.meeting.create({
        data: {
          userId,
          organizationId,
          contactId,
          calendarId: calendar.id,
          scheduledAt: start,
          attendanceStatus: "confirmed",
          externalSyncStatus: "synced",
          externalEventId: "own",
          externalCalendarIntegrationId: integrationId,
          externalCalendarTargetId: "primary",
        },
      });
      const change = {
        cancelled: false,
        scheduledAt: new Date("2099-01-05T10:00:00Z"),
        duration: 30,
        scheduleChanged: true,
      };
      assert.equal(
        await meetings.applyExternalCalendarChange(personal, meeting, change),
        null,
      );
      const moved = await meetings.applyExternalCalendarChange(
        organization,
        meeting,
        change,
      );
      assert.equal(moved?.scheduleVersion, meeting.scheduleVersion + 1);
      assert.equal(moved?.attendanceStatus, "pending");
      assert.equal(moved?.externalSyncStatus, "synced");
      assert.equal(
        await meetings.applyExternalCalendarChange(
          organization,
          meeting,
          change,
        ),
        null,
      );
      const pending = await prisma.meeting.update({
        where: { id: meeting.id },
        data: { externalSyncStatus: "pending" },
      });
      assert.equal(
        await meetings.applyExternalCalendarChange(
          organization,
          pending,
          change,
        ),
        null,
      );
    });

    it("preserves attendance on a Google title edit and synchronizes cancellation without repeating its version", async () => {
      const meeting = await prisma.meeting.create({
        data: {
          userId,
          organizationId,
          contactId,
          calendarId: calendar.id,
          scheduledAt: start,
          attendanceStatus: "confirmed",
          externalSyncStatus: "synced",
          externalEventId: "own",
          externalCalendarIntegrationId: integrationId,
          externalCalendarTargetId: "primary",
        },
      });

      const renamed = await meetings.applyExternalCalendarChange(
        organization,
        meeting,
        { cancelled: false, scheduleChanged: false, title: "New title" },
      );
      assert.equal(renamed?.title, "New title");
      assert.equal(
        (await prisma.meeting.findUnique({ where: { id: meeting.id } }))?.title,
        "New title",
      );
      assert.equal(renamed?.attendanceStatus, "confirmed");
      assert.equal(renamed?.scheduleVersion, meeting.scheduleVersion);
      const cancelled = await meetings.applyExternalCalendarChange(
        organization,
        renamed!,
        { cancelled: true },
      );
      assert.equal(cancelled?.status, "cancelled");
      assert.equal(cancelled?.scheduleVersion, meeting.scheduleVersion + 1);
      assert.equal(
        await meetings.applyExternalCalendarChange(organization, renamed!, {
          cancelled: true,
        }),
        null,
      );
    });

    it("keeps a repointed calendar in the sync inventory while its meetings live in Google", async () => {
      const repointed = await calendars.create(organization, {
        name: "Repointed",
        timezone: "UTC",
      });
      const listed = async () =>
        (await calendars.listGoogleConnected()).map((row) => row.id);
      assert.ok((await listed()).includes(calendar.id));
      assert.equal((await listed()).includes(repointed.id), false);
      await prisma.meeting.create({
        data: {
          userId,
          organizationId,
          contactId,
          calendarId: repointed.id,
          scheduledAt: start,
          externalEventId: "still-in-google",
          externalSyncStatus: "synced",
          externalCalendarIntegrationId: integrationId,
          externalCalendarTargetId: "primary",
        },
      });
      assert.ok((await listed()).includes(repointed.id));
      await prisma.meeting.deleteMany({ where: { calendarId: repointed.id } });
      await prisma.calendar.delete({ where: { id: repointed.id } });
    });

    it("makes a calendar repoint wait for a booking that holds the workspace lock", async () => {
      const order: string[] = [];
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const booking = prisma.$transaction(async (tx) => {
        await lockWorkspace(tx, organization);
        locked();
        await held;
        order.push("booking");
      });
      await lockTaken;
      const repoint = calendars
        .update(organization, calendar.id, { externalCalendarId: null })
        .then(() => order.push("repoint"));
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.deepEqual(order, []);
      release();
      await Promise.all([booking, repoint]);
      assert.deepEqual(order, ["booking", "repoint"]);
      calendar = (await calendars.findByIdForOwner(organization, calendar.id))!;
    });

    it("applies the tracked SQL migration on a disposable schema", async () => {
      const sql = await readFile(
        resolve(
          __dirname,
          "../../../prisma/migrations-pending/20261202120000_google_calendar_sync/migration.sql",
        ),
        "utf8",
      );
      const schema = `calendar_migration_${randomUUID().replace(/-/g, "")}`;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
        await tx.$executeRawUnsafe(
          'CREATE TABLE "Calendar" ("id" UUID PRIMARY KEY)',
        );
        await tx.$executeRawUnsafe(
          'CREATE TABLE "CalendarIntegration" ("id" UUID PRIMARY KEY)',
        );
        for (const statement of sql.split(";").filter((value) => value.trim()))
          await tx.$executeRawUnsafe(statement);
        const tables = await tx.$queryRaw<
          Array<{ name: string }>
        >`SELECT tablename AS name FROM pg_tables WHERE schemaname = ${schema}`;
        assert.ok(
          tables.some((table) => table.name === "CalendarExternalEvent"),
        );
        assert.ok(
          tables.some((table) => table.name === "CalendarExternalSnapshot"),
        );
        await tx.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      });
    });
  },
);
