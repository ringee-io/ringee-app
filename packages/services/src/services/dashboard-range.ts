import { BadRequestException } from "@nestjs/common";

/**
 * Time windows for the dashboard figures agents read (DP-205): the preset
 * ranges of `get_call_analytics` and the calendar day of `get_day_activity`.
 * They used to be computed in the MCP adapter; here REST can reuse them.
 */

/** A fixed offset such as `-04:00`, in minutes east of UTC. */
function offsetMinutes(utcOffset: string): number {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(utcOffset);
  if (!match) {
    throw new BadRequestException(
      "utcOffset must look like +HH:MM or -HH:MM (e.g. -04:00).",
    );
  }
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "-" ? -minutes : minutes;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Absolute start and end of one calendar day at a fixed UTC offset. An offset
 * rather than an IANA zone keeps the boundaries unambiguous without a
 * timezone database.
 */
export function dayWindow(
  date: string,
  utcOffset = "+00:00",
): { start: Date; end: Date } {
  const start = new Date(`${date}T00:00:00.000${utcOffset}`);
  const end = new Date(`${date}T23:59:59.999${utcOffset}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new BadRequestException(
      `Invalid date/utcOffset combination: ${date} ${utcOffset}`,
    );
  }
  return { start, end };
}

/**
 * `from`/`to` (preferred) or a preset (`today`, `7d`, …) as absolute instants.
 *
 * Presets are computed in `utcOffset` when it is given, so "today" is the
 * caller's day. Without it they use the server's own clock, as they always
 * have (AUDIT B-10). Undefined when neither a window nor a known preset is
 * given: the dashboard then applies its own default.
 */
export function resolveDashboardRange(
  input: { range?: string; from?: string; to?: string; utcOffset?: string },
  now: Date = new Date(),
): { start: Date; end: Date } | undefined {
  if (input.from && input.to) {
    const start = new Date(input.from);
    const end = new Date(input.to);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException("Invalid from/to datetime");
    }
    return { start, end };
  }
  if (!input.range) return undefined;
  return input.utcOffset
    ? presetAtOffset(input.range, offsetMinutes(input.utcOffset), now)
    : presetInServerClock(input.range, now);
}

/** The presets in the server's local time — the behavior without an offset. */
function presetInServerClock(
  range: string,
  now: Date,
): { start: Date; end: Date } | undefined {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  switch (range) {
    case "today":
      return { start, end };
    case "yesterday": {
      start.setDate(start.getDate() - 1);
      const yEnd = new Date(start);
      yEnd.setHours(23, 59, 59, 999);
      return { start, end: yEnd };
    }
    case "7d":
      start.setDate(start.getDate() - 6);
      return { start, end };
    case "30d":
      start.setDate(start.getDate() - 29);
      return { start, end };
    case "this_month":
      start.setDate(1);
      return { start, end };
    case "last_month":
      return {
        start: new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0),
        end: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
      };
    default:
      return undefined;
  }
}

/** The same presets on the calendar of a fixed offset. */
function presetAtOffset(
  range: string,
  offset: number,
  now: Date,
): { start: Date; end: Date } | undefined {
  const shift = offset * 60 * 1000;
  // The wall clock at that offset, read with the UTC getters.
  const wall = new Date(now.getTime() + shift);
  const y = wall.getUTCFullYear();
  const m = wall.getUTCMonth();
  const d = wall.getUTCDate();
  const at = (year: number, month: number, day: number) =>
    new Date(Date.UTC(year, month, day) - shift);
  const todayStart = at(y, m, d);
  const todayEnd = new Date(todayStart.getTime() + DAY_MS - 1);

  switch (range) {
    case "today":
      return { start: todayStart, end: todayEnd };
    case "yesterday":
      return {
        start: at(y, m, d - 1),
        end: new Date(todayStart.getTime() - 1),
      };
    case "7d":
      return { start: at(y, m, d - 6), end: todayEnd };
    case "30d":
      return { start: at(y, m, d - 29), end: todayEnd };
    case "this_month":
      return { start: at(y, m, 1), end: todayEnd };
    case "last_month":
      return {
        start: at(y, m - 1, 1),
        end: new Date(at(y, m, 1).getTime() - 1),
      };
    default:
      return undefined;
  }
}
