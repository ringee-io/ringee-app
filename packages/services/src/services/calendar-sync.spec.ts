import "reflect-metadata";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { CalendarService } from "./calendar.service";
import { MeetingService } from "./meeting.service";

const ctx = { userId: "owner", organizationId: null };
const calendar = {
  id: "calendar",
  userId: "owner",
  organizationId: null,
  isDefault: true,
  timezone: "UTC",
  calendarIntegrationId: "google",
  externalCalendarId: "primary",
  archivedAt: null,
};
const integration = {
  id: "google",
  provider: "google",
  accessToken: "test-only",
  expiresAt: null,
};
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function build(capacity: number | null = 1) {
  let snapshot: Array<{
    start: Date;
    end: Date;
    title: string;
    blocksTime: boolean;
  }> = [];
  let writes = 0;
  const service = new CalendarService(
    { findByIdForOwner: async () => integration } as never,
    { findBusySlots: async () => [] } as never,
    {
      list: async () => [
        {
          id: "rule",
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          startMinute: 9 * 60,
          endMinute: 11 * 60,
          capacity,
        },
      ],
    } as never,
    {
      ensureDefault: async () => calendar,
      list: async () => [calendar],
      findByIdForOwner: async () => calendar,
      replaceExternalEvents: async (
        _ctx: unknown,
        _calendar: unknown,
        _target: unknown,
        _range: unknown,
        rows: typeof snapshot,
      ) => {
        writes += 1;
        snapshot = rows;
        return true;
      },
      findExternalEvents: async (
        _ctx: unknown,
        _scope: unknown,
        _start: unknown,
        _end: unknown,
        onlyBusy: boolean,
      ) =>
        onlyBusy
          ? snapshot.filter((event) => event.blocksTime)
          : snapshot.map((event, i) => ({
              ...event,
              id: String(i),
              syncedAt: new Date(),
              location: null,
              externalUrl: null,
            })),
    } as never,
    {} as never,
  );
  return { service, writes: () => writes, snapshot: () => snapshot };
}
const busyEvent = {
  id: "external",
  summary: "Demo",
  start: { dateTime: "2099-01-05T09:15:00Z" },
  end: { dateTime: "2099-01-05T10:15:00Z" },
};
function respond(items: unknown[]) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ timeZone: "UTC", items }))) as typeof fetch;
}

describe("Connected Google calendar availability (CAL-005)", () => {
  it("blocks partial overlaps even with unlimited Ringee capacity", async () => {
    respond([busyEvent]);
    const h = build(null);
    const slots = await h.service.getBookableSlots(ctx, {
      date: "2099-01-05",
      durationMinutes: 30,
    });
    assert.deepEqual(
      slots.map((slot) => slot.start),
      ["2099-01-05T10:30:00.000Z"],
    );
    assert.equal(h.snapshot()[0].title, "[Google Calendar] Demo");
  });

  it("keeps transparent and declined events visible without reserving time", async () => {
    respond([{ ...busyEvent, transparency: "transparent" }]);
    const h = build();
    assert.equal(
      (
        await h.service.getBookableSlots(ctx, {
          date: "2099-01-05",
          durationMinutes: 30,
        })
      ).length,
      4,
    );
    assert.equal(h.snapshot().length, 1);
    assert.equal(h.snapshot()[0].blocksTime, false);
  });

  it("uses Google's zone and exclusive end for all-day reservations", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          timeZone: "America/New_York",
          items: [
            {
              id: "day",
              start: { date: "2099-01-05" },
              end: { date: "2099-01-06" },
            },
          ],
        }),
      )) as typeof fetch;
    const h = build();
    assert.deepEqual(
      await h.service.getBookableSlots(ctx, {
        date: "2099-01-05",
        durationMinutes: 30,
      }),
      [],
    );
    assert.equal(
      h.snapshot()[0].start.toISOString(),
      "2099-01-05T05:00:00.000Z",
    );
    assert.equal(h.snapshot()[0].end.toISOString(), "2099-01-06T05:00:00.000Z");
  });

  it("refuses unavailable Google reads and never publishes an empty snapshot on failure", async () => {
    globalThis.fetch = (async () =>
      new Response("", { status: 503 })) as typeof fetch;
    const h = build();
    await assert.rejects(
      h.service.getBookableSlots(ctx, {
        date: "2099-01-05",
        durationMinutes: 30,
      }),
      /could not be verified/,
    );
    assert.equal(h.writes(), 0);
  });

  it("returns imports with a prefix and explicit exclusion from voice follow-up", async () => {
    respond([busyEvent]);
    const h = build();
    const events = await h.service.listImportedEvents(
      ctx,
      "2099-01-05T00:00:00Z",
      "2099-01-06T00:00:00Z",
    );
    assert.equal(events[0].source, "external_calendar");
    assert.equal(events[0].aiFollowUpEligible, false);
    assert.equal(events[0].title, "[Google Calendar] Demo");
    assert.equal("contactId" in events[0], false);
  });

  it("prefixes the Google copy with Ringee and keeps its deterministic event id", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      return new Response(JSON.stringify(body));
    }) as typeof fetch;
    const service = new CalendarService(
      { findByIdForOwner: async () => integration } as never,
      {
        markExternalSyncPending: async () => true,
        recordExternalSync: async () => ({ externalSyncStatus: "synced" }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const meeting = {
      id: "12345678-1234-1234-1234-123456789abc",
      scheduledAt: new Date("2099-01-05T10:00:00Z"),
      duration: 30,
      title: "Demo",
      scheduleVersion: 1,
    };
    await service.syncMeetingToExternalCalendar(ctx, meeting as never, {
      destination: {
        integrationId: integration.id,
        externalCalendarId: "primary",
      },
    });
    assert.equal(bodies[0].summary, "[Ringee] Demo");
    assert.equal(bodies[0].id, "ringee12345678123412341234123456789abc");

    // A Ringee title that itself starts with the marker keeps it: the pull
    // strips exactly one, so both titles survive the round trip.
    await service.syncMeetingToExternalCalendar(
      ctx,
      { ...meeting, title: "[Ringee] Demo" } as never,
      {
        destination: {
          integrationId: integration.id,
          externalCalendarId: "primary",
        },
      },
    );
    assert.equal(bodies[1].summary, "[Ringee] [Ringee] Demo");
  });
});

describe("Periodic two-way calendar synchronization", () => {
  function worker(rows: Array<Record<string, unknown>>) {
    const events: string[] = [];
    const changes: Array<Record<string, unknown>> = [];
    const original = {
      id: "booked",
      ...ctx,
      calendarId: calendar.id,
      scheduledAt: new Date("2099-01-05T09:00:00Z"),
      duration: 30,
      title: "Demo",
      location: null,
      scheduleVersion: 1,
      externalEventId: "own-event",
      externalSyncStatus: "synced",
      status: "scheduled",
    };
    const service = new MeetingService(
      {
        listForCalendarSync: async (
          _ctx: unknown,
          _scope: unknown,
          _range: unknown,
          afterId?: string,
        ) => (afterId ? [] : rows.map((row) => ({ ...original, ...row }))),
        applyExternalCalendarChange: async (
          _ctx: unknown,
          _meeting: unknown,
          change: Record<string, unknown>,
        ) => {
          changes.push(change);
          return { ...original, ...change, externalSyncStatus: "synced" };
        },
      } as never,
      {} as never,
      {
        listGoogleConnectedCalendars: async (after?: string) =>
          after ? [] : [calendar],
        resolveCalendar: async () => ({
          calendar,
          scope: { calendarId: calendar.id, isDefault: true },
        }),
        refreshExternalEvents: async () => {
          events.push("import");
        },
        readExternalMeetingEvent: async () => ({
          title: "[Ringee] Demo",
          deleted: false,
          location: null,
        }),
        externalEventBounds: () => ({
          start: new Date("2099-01-05T10:00:00Z"),
          end: new Date("2099-01-05T10:30:00Z"),
        }),
        moveExternalEvent: async () => {
          events.push("external-already-synced");
        },
      } as never,
      {} as never,
      {
        replanMeetingCalls: async () => {
          events.push("replan");
        },
        rescheduleForSubject: async () => {
          events.push("reschedule-reminder");
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service.retryExternalSync = async (_ctx, id) => {
      events.push(`push:${id}`);
      return original as never;
    };
    return { service, events, changes };
  }

  it("pushes pending changes and cancellations, accepts settled Google moves, and refreshes imports", async () => {
    const h = worker([
      { id: "new", externalEventId: null, externalSyncStatus: "pending" },
      { id: "cancel", status: "cancelled" },
      { id: "move" },
    ]);
    await h.service.syncGoogleCalendars();
    assert.deepEqual(h.events, [
      "push:new",
      "push:cancel",
      "replan",
      "reschedule-reminder",
      "external-already-synced",
      "import",
    ]);
    assert.equal(h.changes[0].scheduleChanged, true);
    assert.equal(h.changes[0].scheduledAt instanceof Date, true);
  });

  it("refreshes Google reservations without creating meetings or scheduling voice follow-up", async () => {
    const h = worker([]);
    await h.service.syncGoogleCalendars();
    assert.deepEqual(h.events, ["import"]);
    assert.deepEqual(h.changes, []);
  });

  it("keeps a location edited in Ringee: the event's location is never read back over it", async () => {
    const h = worker([
      {
        id: "located",
        scheduledAt: new Date("2099-01-05T10:00:00Z"),
        location: "Office 3",
      },
    ]);
    await h.service.syncGoogleCalendars();
    assert.deepEqual(h.changes, []);
    assert.deepEqual(h.events, ["import"]);
  });
});
