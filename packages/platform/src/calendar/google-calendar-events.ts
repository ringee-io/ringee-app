/** Provider-neutral event facts. Date-only boundaries use the calendar's zone. */
export interface ExternalCalendarEvent {
  id: string;
  title: string;
  start: string | null;
  end: string | null;
  timeZone: string;
  allDay: boolean;
  blocksTime: boolean;
  deleted: boolean;
  location: string | null;
  url: string | null;
  updatedAt: string | null;
}

interface GoogleEvent {
  id: string;
  summary?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string };
  status?: string;
  transparency?: string;
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
  hangoutLink?: string;
  location?: string;
  htmlLink?: string;
  updated?: string;
}

function normalize(
  event: GoogleEvent,
  timeZone: string,
): ExternalCalendarEvent {
  return {
    id: event.id,
    title: (event.summary || "Google Calendar").slice(0, 1000),
    start: event.start?.dateTime ?? event.start?.date ?? null,
    end: event.end?.dateTime ?? event.end?.date ?? null,
    timeZone: event.start?.timeZone ?? timeZone,
    allDay: !!event.start?.date,
    blocksTime:
      event.status !== "cancelled" &&
      event.transparency !== "transparent" &&
      !event.attendees?.some(
        (attendee) => attendee.self && attendee.responseStatus === "declined",
      ),
    deleted: event.status === "cancelled",
    location: event.hangoutLink ?? event.location ?? null,
    url: event.htmlLink ?? null,
    updatedAt: event.updated ?? null,
  };
}

function eventsUrl(calendarId: string): string {
  return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
}

/** The calendar's own zone, which date-only boundaries are read in. The event
 * list carries it; a single event does not. */
async function calendarTimeZone(input: {
  accessToken: string;
  calendarId: string;
}): Promise<string> {
  const response = await fetch(
    `${eventsUrl(input.calendarId)}?maxResults=1&fields=timeZone`,
    {
      headers: { Authorization: `Bearer ${input.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok)
    throw new Error(`Google Calendar read error: ${response.status}`);
  return ((await response.json()) as { timeZone?: string }).timeZone ?? "UTC";
}

/** Fetch every page before publishing a snapshot; partial calendars never look free. */
export async function readGoogleCalendarEvents(input: {
  accessToken: string;
  calendarId: string;
  start: Date;
  end: Date;
}): Promise<ExternalCalendarEvent[]> {
  const events: ExternalCalendarEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({
      timeMin: input.start.toISOString(),
      timeMax: input.end.toISOString(),
      singleEvents: "true",
      showDeleted: "true",
      maxResults: "1000",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const response = await fetch(`${eventsUrl(input.calendarId)}?${params}`, {
      headers: { Authorization: `Bearer ${input.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok)
      throw new Error(`Google Calendar read error: ${response.status}`);
    const body = (await response.json()) as {
      items?: GoogleEvent[];
      timeZone?: string;
      nextPageToken?: string;
    };
    events.push(
      ...(body.items ?? []).map((event) =>
        normalize(event, body.timeZone ?? "UTC"),
      ),
    );
    pageToken = body.nextPageToken;
    if (!pageToken) return events;
  }
  throw new Error("Google Calendar event page limit exceeded");
}

/** A missing event is a deletion, while provider failures remain failures. */
export async function readGoogleCalendarEvent(input: {
  accessToken: string;
  calendarId: string;
  eventId: string;
}): Promise<ExternalCalendarEvent> {
  const response = await fetch(
    `${eventsUrl(input.calendarId)}/${encodeURIComponent(input.eventId)}`,
    {
      headers: { Authorization: `Bearer ${input.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (response.status === 404) {
    // Losing calendar access also returns 404. It must never cancel every
    // Ringee booking as if the individual events had been deleted.
    const calendar = await fetch(
      `${eventsUrl(input.calendarId)}?maxResults=1&fields=kind`,
      {
        headers: { Authorization: `Bearer ${input.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!calendar.ok)
      throw new Error(`Google Calendar access error: ${calendar.status}`);
  }
  if (response.status === 404 || response.status === 410)
    return normalize({ id: input.eventId, status: "cancelled" }, "UTC");
  if (!response.ok)
    throw new Error(`Google Calendar read error: ${response.status}`);
  const event = (await response.json()) as GoogleEvent;
  // An all-day event moved in Google starts at midnight in its calendar's
  // zone, as in the list read; a timed event carries its own offset.
  const timeZone =
    event.start?.date && !event.start.timeZone
      ? await calendarTimeZone(input)
      : "UTC";
  return normalize(event, timeZone);
}
