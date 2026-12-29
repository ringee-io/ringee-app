/**
 * How the assistant writes times: in the language of the dashboard and in the
 * person's own time zone, which is the browser's. `timeZone` is only passed by
 * the tests.
 */

interface Zone {
  locale: string;
  timeZone?: string;
}

const dayKey = (date: Date, { timeZone }: Zone) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);

export const timeText = (date: Date, { locale, timeZone }: Zone) =>
  new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit'
  }).format(date);

/** "Fri, Nov 6", with the year when it is another one. */
export function dateText(date: Date, now: Date, { locale, timeZone }: Zone) {
  const sameYear =
    dayKey(date, { locale, timeZone }).slice(0, 4) ===
    dayKey(now, { locale, timeZone }).slice(0, 4);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' })
  }).format(date);
}

export const isSameDay = (a: Date, b: Date, zone: Zone) =>
  dayKey(a, zone) === dayKey(b, zone);

/** Which group of the history a moment belongs to. */
export function historyGroup(
  date: Date,
  now: Date,
  zone: Zone
): 'today' | 'yesterday' | 'earlier' {
  if (isSameDay(date, now, zone)) return 'today';
  // Noon of the day before: no change of clocks moves it to another day.
  const [year, month, day] = dayKey(now, zone).split('-').map(Number);
  const yesterday = new Date(Date.UTC(year!, month! - 1, day! - 1, 12));
  return dayKey(date, zone) === dayKey(yesterday, { ...zone, timeZone: 'UTC' })
    ? 'yesterday'
    : 'earlier';
}

/** "America/New_York" → "New York". Null for a zone that names no place. */
export function cityOf(timeZone: string): string | null {
  if (!timeZone.includes('/') || timeZone.startsWith('Etc/')) return null;
  return timeZone.split('/').at(-1)!.replace(/_/g, ' ');
}

/**
 * The same moment on the contact's clock, with the weekday when it is another
 * day there. Null when their clock reads like the person's, or the zone is not
 * a real one: then there is nothing to add.
 */
export function theirTime(
  date: Date,
  theirZone: string | null | undefined,
  zone: Zone
): { time: string; place: string } | null {
  if (!theirZone) return null;
  try {
    const theirs = { locale: zone.locale, timeZone: theirZone };
    const sameDay = dayKey(date, theirs) === dayKey(date, zone);
    if (sameDay && timeText(date, theirs) === timeText(date, zone)) return null;
    return {
      time: new Intl.DateTimeFormat(zone.locale, {
        timeZone: theirZone,
        hour: 'numeric',
        minute: '2-digit',
        ...(sameDay ? {} : { weekday: 'short' })
      }).format(date),
      place: cityOf(theirZone) ?? theirZone
    };
  } catch {
    return null;
  }
}

/** "Maria Gonzalez" → "MG"; one name gives its first two letters. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1
      ? [...words[0]!][0]! + [...words.at(-1)!][0]!
      : [...(words[0] ?? '')].slice(0, 2).join('');
  return letters.toUpperCase();
}
