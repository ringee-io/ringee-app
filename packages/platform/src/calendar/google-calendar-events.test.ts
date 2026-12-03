import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readGoogleCalendarEvent,
  readGoogleCalendarEvents,
} from "./google-calendar-events";

afterEach(() => vi.unstubAllGlobals());
const input = {
  accessToken: "test-only",
  calendarId: "team@example.com",
  start: new Date("2099-01-01T00:00:00Z"),
  end: new Date("2099-01-02T00:00:00Z"),
};

describe("Google calendar event adapter", () => {
  it("expands recurrence, follows every page and preserves date-only zone boundaries", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            timeZone: "America/New_York",
            items: [
              {
                id: "all-day",
                start: { date: "2099-01-01" },
                end: { date: "2099-01-02" },
              },
            ],
            nextPageToken: "second",
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              { id: "free", transparency: "transparent" },
              {
                id: "declined",
                attendees: [{ self: true, responseStatus: "declined" }],
              },
            ],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    const events = await readGoogleCalendarEvents(input);
    expect(events[0]).toMatchObject({
      id: "all-day",
      start: "2099-01-01",
      end: "2099-01-02",
      allDay: true,
      timeZone: "America/New_York",
      blocksTime: true,
    });
    expect(events.slice(1)).toEqual([
      expect.objectContaining({ id: "free", blocksTime: false }),
      expect.objectContaining({ id: "declined", blocksTime: false }),
    ]);
    const first = new URL(fetcher.mock.calls[0][0]);
    expect(first.searchParams.get("singleEvents")).toBe("true");
    expect(first.pathname).toContain("team%40example.com");
    expect(
      new URL(fetcher.mock.calls[1][0]).searchParams.get("pageToken"),
    ).toBe("second");
  });

  it("rejects a failed later page instead of returning a partial free calendar", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ items: [], nextPageToken: "next" })),
        )
        .mockResolvedValueOnce(new Response("", { status: 503 })),
    );
    await expect(readGoogleCalendarEvents(input)).rejects.toThrow("503");
  });

  it("treats only absence as deletion, while authentication errors remain errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 410 })),
    );
    expect(
      await readGoogleCalendarEvent({ ...input, eventId: "gone" }),
    ).toMatchObject({ deleted: true, blocksTime: false });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 401 })),
    );
    await expect(
      readGoogleCalendarEvent({ ...input, eventId: "gone" }),
    ).rejects.toThrow("401");
  });

  it("reads a single all-day event in its calendar's zone, keeping the exclusive end", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "own-event",
            start: { date: "2099-01-05" },
            end: { date: "2099-01-06" },
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ timeZone: "America/New_York" })),
      );
    vi.stubGlobal("fetch", fetcher);
    expect(
      await readGoogleCalendarEvent({ ...input, eventId: "own-event" }),
    ).toMatchObject({
      allDay: true,
      start: "2099-01-05",
      end: "2099-01-06",
      timeZone: "America/New_York",
    });
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("fields")).toBe(
      "timeZone",
    );

    // A timed event needs no second read.
    const timed = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "own-event",
          start: { dateTime: "2099-01-05T10:00:00-05:00" },
          end: { dateTime: "2099-01-05T10:30:00-05:00" },
        }),
      ),
    );
    vi.stubGlobal("fetch", timed);
    await readGoogleCalendarEvent({ ...input, eventId: "own-event" });
    expect(timed).toHaveBeenCalledTimes(1);
  });

  it("does not interpret revoked calendar access as a deleted meeting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 404 })),
    );
    await expect(
      readGoogleCalendarEvent({ ...input, eventId: "own-event" }),
    ).rejects.toThrow("access error");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ id: input.calendarId })),
        ),
    );
    expect(
      await readGoogleCalendarEvent({ ...input, eventId: "deleted-event" }),
    ).toMatchObject({ deleted: true });
  });
});
