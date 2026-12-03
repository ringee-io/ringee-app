/**
 * Date ranges of the history screens (Activities, Callbacks), in whole days
 * of the viewer's own calendar. Both ends are included: "Oct 30 – Nov 5" runs
 * from the start of Oct 30 to the end of Nov 5 where the viewer is.
 */

/** "YYYY-MM-DD" days; both empty for "All dates". */
export interface DayRange {
  from: string;
  to: string;
}

export const ALL_DATES: DayRange = { from: '', to: '' };

export type RangePreset = 'today' | 'last7' | 'last30' | 'week' | 'all';

export const RANGE_PRESETS: RangePreset[] = [
  'today',
  'last7',
  'last30',
  'week',
  'all'
];

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of an instant. */
export function ymd(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The start of a local calendar day. */
export function parseYmd(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year!, (month ?? 1) - 1, day ?? 1);
}

export function isValidYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return ymd(parseYmd(value)) === value;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** A quick range, counted back from today (weeks start on Monday). */
export function presetRange(preset: RangePreset, now: Date): DayRange {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case 'all':
      return ALL_DATES;
    case 'today':
      return { from: ymd(today), to: ymd(today) };
    case 'last7':
      return { from: ymd(addDays(today, -6)), to: ymd(today) };
    case 'last30':
      return { from: ymd(addDays(today, -29)), to: ymd(today) };
    case 'week': {
      const monday = addDays(today, -((today.getDay() + 6) % 7));
      return { from: ymd(monday), to: ymd(addDays(monday, 6)) };
    }
  }
}

/** The preset a range is, if it is one. */
export function presetOf(range: DayRange, now: Date): RangePreset | null {
  return (
    RANGE_PRESETS.find((preset) => {
      const other = presetRange(preset, now);
      return other.from === range.from && other.to === range.to;
    }) ?? null
  );
}

/**
 * The instants a range covers, for the API: the start of its first day and
 * the last millisecond of its last day, both where the viewer is.
 */
export function rangeInstants(range: DayRange): {
  dateFrom?: string;
  dateTo?: string;
} {
  if (!range.from || !range.to) return {};
  // The start of the next day, built from its date: a last day whose
  // midnight a DST change skips starts at 1:00, and adding a day to that
  // would keep the hour and run an hour into the day after.
  const [year, month, day] = range.to.split('-').map(Number);
  const end = new Date(new Date(year!, month! - 1, day! + 1).getTime() - 1);
  return {
    dateFrom: parseYmd(range.from).toISOString(),
    dateTo: end.toISOString()
  };
}

/** The bounds of the viewer's today, for "Due today" and "Upcoming". */
export function todayBounds(now: Date): { dayStart: string; dayEnd: string } {
  const instants = rangeInstants({ from: ymd(now), to: ymd(now) });
  return { dayStart: instants.dateFrom!, dayEnd: instants.dateTo! };
}
