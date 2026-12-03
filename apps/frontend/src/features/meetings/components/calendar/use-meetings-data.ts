'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useAutomationApi } from '@/features/ai-voice-agents/automations/api';
import { useVoiceAgentsRail } from '@/features/ai-voice-agents/automations/store';
import { browserTimeZone, dateKey } from './calendar-utils';
import type {
  CalendarMeeting,
  ImportedCalendarEvent,
  MeetingsResponse,
  ReminderPlan,
  RingeeCalendar
} from './types';

/** A month grid holds six weeks: most fit in one page, all of them load. */
const RANGE_PAGE_SIZE = 500;
const UPCOMING_LIMIT = 50;

/** A display contact only: imports never create a CRM contact or a Meeting. */
function importedEntry(event: ImportedCalendarEvent): CalendarMeeting {
  return {
    ...event,
    status: 'scheduled',
    notes: null,
    contact: {
      id: '',
      name: event.title,
      phoneNumber: '',
      company: null,
      email: null
    }
  };
}

/** The local midnight that ends the day `at` falls in. */
const endOfLocalDay = (at: Date) =>
  new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();

/**
 * An import as the grid draws it. An event that runs past its own day becomes
 * one entry per local day it covers in the range, each cut to that day, so a
 * multi-day reservation shows in every column it blocks; `span` keeps the
 * whole event for its details. Only the drawing is cut: availability is
 * checked on the server against the stored event.
 */
function importedEntries(
  event: ImportedCalendarEvent,
  range: { from: number; to: number }
): CalendarMeeting[] {
  const entry = importedEntry(event);
  const start = new Date(event.scheduledAt);
  const end = start.getTime() + event.duration * 60_000;
  if (endOfLocalDay(start) >= end) return [entry];
  const last = Math.min(end, range.to);
  const segments: CalendarMeeting[] = [];
  let at = new Date(Math.max(start.getTime(), range.from));
  while (at.getTime() < last) {
    const until = Math.min(endOfLocalDay(at), last);
    segments.push({
      ...entry,
      id: `${event.id}:${at.toISOString()}`,
      scheduledAt: at.toISOString(),
      duration: (until - at.getTime()) / 60_000,
      span: { scheduledAt: event.scheduledAt, duration: event.duration }
    });
    at = new Date(until);
  }
  return segments;
}

/**
 * The meetings a view shows (`from`–`to`), the upcoming ones for the side
 * column, and the workspace's calendars. What is on screen stays while the
 * next range loads, so moving between weeks never blanks the grid.
 */
export function useMeetingsData(range: { from: Date; to: Date }) {
  const api = useApi();
  const [meetings, setMeetings] = useState<CalendarMeeting[]>([]);
  const [upcoming, setUpcoming] = useState<CalendarMeeting[]>([]);
  const [upcomingTotal, setUpcomingTotal] = useState(0);
  const [calendars, setCalendars] = useState<RingeeCalendar[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [importFailed, setImportFailed] = useState(false);
  const request = useRef(0);
  const fromIso = range.from.toISOString();
  const toIso = range.to.toISOString();

  const loadRange = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const page = (n: number) =>
        api.get<MeetingsResponse>(
          `/meetings?${new URLSearchParams({
            from: fromIso,
            to: toIso,
            limit: String(RANGE_PAGE_SIZE),
            page: String(n)
          })}`
        );
      // Every page or none: a grid missing some meetings would read as free.
      const [first, imported] = await Promise.all([
        page(1),
        api
          .get<
            ImportedCalendarEvent[]
          >(`/calendar/external-events?${new URLSearchParams({ from: fromIso, to: toIso })}`)
          .catch(() => null)
      ]);
      if (id !== request.current) return;
      const rest = await Promise.all(
        Array.from({ length: Math.max(0, first.meta.totalPages - 1) }, (_, i) =>
          page(i + 2)
        )
      );
      if (id !== request.current) return;
      const byId = new Map<string, CalendarMeeting>();
      for (const res of [first, ...rest])
        for (const m of res.data) byId.set(m.id, m);
      const shown = {
        from: new Date(fromIso).getTime(),
        to: new Date(toIso).getTime()
      };
      if (imported)
        for (const event of imported)
          for (const entry of importedEntries(event, shown))
            byId.set(entry.id, entry);
      setMeetings((previous) => [
        ...byId.values(),
        ...(imported === null
          ? previous.filter(
              (meeting) =>
                meeting.source === 'external_calendar' &&
                meeting.scheduledAt < toIso &&
                new Date(meeting.scheduledAt).getTime() +
                  meeting.duration * 60_000 >
                  new Date(fromIso).getTime()
            )
          : [])
      ]);
      // A Google outage must not hide the workspace's actual Ringee bookings:
      // the grid keeps them, with the prior imports, and reports the failed
      // import beside them. Slot validation still fails closed.
      setFailed(false);
      setImportFailed(imported === null);
    } catch {
      if (id === request.current) setFailed(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [api, fromIso, toIso]);

  const loadUpcoming = useCallback(async () => {
    try {
      const res = await api.get<MeetingsResponse>(
        `/meetings?upcoming=true&limit=${UPCOMING_LIMIT}`
      );
      setUpcoming(res.data);
      setUpcomingTotal(res.meta.total);
    } catch {
      // The side column keeps what it had; the grid reports failures.
    }
  }, [api]);

  const loadCalendars = useCallback(async () => {
    try {
      setCalendars(await api.get<RingeeCalendar[]>('/calendar/calendars'));
    } catch {
      // Without the list, meetings still show; only names and sync are lost.
    }
  }, [api]);

  useEffect(() => {
    void loadRange();
    // The side column's upcoming meetings follow the same clock as the grid.
    const timer = window.setInterval(() => {
      void loadRange();
      void loadUpcoming();
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      request.current += 1;
    };
  }, [loadRange, loadUpcoming]);

  useEffect(() => {
    void loadUpcoming();
    void loadCalendars();
  }, [loadUpcoming, loadCalendars]);

  const refresh = useCallback(async () => {
    await Promise.all([loadRange(), loadUpcoming()]);
  }, [loadRange, loadUpcoming]);

  return {
    meetings,
    upcoming,
    upcomingTotal,
    calendars,
    loading,
    /** The workspace's own meetings could not be read: nothing to draw. */
    failed,
    /** Only the connected calendar's events failed; Ringee meetings stand. */
    importFailed,
    refresh,
    /** Swap one meeting in place, the moment the server answers. */
    replace: useCallback((meeting: CalendarMeeting) => {
      const swap = (list: CalendarMeeting[]) =>
        list.map((m) => (m.id === meeting.id ? { ...m, ...meeting } : m));
      setMeetings(swap);
      setUpcoming(swap);
    }, [])
  };
}

/**
 * The reminders setup of the AI Voice Agents, when it is on: which calendars
 * it watches, how long before a meeting it calls and the agent's name. Read
 * only inside the automations pilot; elsewhere meetings read as before.
 */
export function useReminderPlan(): {
  plan: ReminderPlan | null;
  /** The pilot is on for this workspace. */
  pilot: boolean;
  remindersOn: boolean;
} {
  const automations = useAutomationApi();
  const pilot = useVoiceAgentsRail((state) => state.summary?.enabled === true);
  const remindersOn = useVoiceAgentsRail(
    (state) => state.summary?.capabilities.reminders === 'active'
  );
  const [plan, setPlan] = useState<ReminderPlan | null>(null);

  useEffect(() => {
    if (!pilot || !remindersOn) {
      setPlan(null);
      return;
    }
    let active = true;
    automations
      .panel()
      .then((panel) => {
        if (!active) return;
        const card = panel.cards.find(
          (c) => c.capability === 'reminders' && c.state === 'active'
        );
        const offset = card?.reminders?.offsetMinutes;
        setPlan(
          card?.reminders && offset != null
            ? {
                agentName: card.agent?.name ?? null,
                offsetMinutes: offset,
                calendarIds: new Set(
                  card.reminders.calendars.map((calendar) => calendar.id)
                )
              }
            : null
        );
      })
      .catch(() => {
        if (active) setPlan(null);
      });
    return () => {
      active = false;
    };
  }, [automations, pilot, remindersOn]);

  return { plan, pilot, remindersOn };
}

interface AvailabilitySlot {
  time: string;
  available: boolean;
  eventName?: string;
}

/**
 * A calendar's open start times on a day (`GET /calendar/availability`),
 * read in the browser's zone like the grid. Ringee's availability is the
 * authority; nothing is offered when it cannot be read.
 */
export function useOpenSlots({
  calendarId,
  date,
  duration,
  enabled = true
}: {
  calendarId: string | null;
  date: Date;
  duration: number;
  enabled?: boolean;
}) {
  const api = useApi();
  const [result, setResult] = useState<{
    key: string;
    slots: AvailabilitySlot[];
    failed: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const day = dateKey(date);
  const key = JSON.stringify([calendarId, day, duration]);

  const load = useCallback(async () => {
    const id = ++request.current;
    if (!enabled) {
      setResult(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const params = new URLSearchParams({
        date: day,
        timeZone: browserTimeZone(),
        duration: String(duration)
      });
      if (calendarId) params.set('calendarId', calendarId);
      const res = await api.get<AvailabilitySlot[]>(
        `/calendar/availability?${params}`
      );
      if (id !== request.current) return;
      setResult({ key, slots: res, failed: false });
    } catch {
      if (id !== request.current) return;
      setResult({ key, slots: [], failed: true });
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [api, calendarId, day, duration, enabled, key]);

  useEffect(() => {
    void load();
    if (!enabled) return;
    const timer = window.setInterval(() => void load(), 60_000);
    window.addEventListener('focus', load);
    // A disabled query or an unmount also invalidates an in-flight answer.
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
      request.current += 1;
    };
  }, [enabled, load]);

  // Never expose the previous calendar/day/duration's times during a new query.
  const current = enabled && result?.key === key ? result : null;
  const allSlots = current?.slots ?? [];
  return {
    slots: allSlots.filter((slot) => slot.available).map((slot) => slot.time),
    allSlots,
    loading: enabled && (loading || !current),
    failed: current?.failed ?? false,
    reload: load
  };
}
