import type { Topic, TurnEnd } from '@/features/assistant/types';
import type { AssistantUsageStats } from '../api';
import { formatDuration, formatMoney, formatMoneyPrecise } from './format';

const TOPIC_LABEL: Record<Topic, string> = {
  call: 'Calls',
  contact: 'Contacts',
  callback: 'Callbacks',
  meeting: 'Meetings',
  campaign: 'Campaigns',
  numbers: 'Results and activity',
  other: 'Something else'
};

const END_LABEL: Record<TurnEnd, string> = {
  stop: 'Answered in full',
  cancelled: 'Stopped by the person',
  refusal: 'Refused by Claude',
  length: 'Too long, cut short',
  step_limit: 'Too many steps',
  insufficient_credit: 'Out of credit',
  timeout: 'Took too long',
  interrupted: 'Interrupted',
  error: 'Failed'
};

/** `start_ai_voice_agent_call` reads "Start AI voice agent call". */
export function spokenName(name: string): string {
  const words = name
    .replace(/_/g, ' ')
    .replace(/\b(ai|dnc|i)\b/g, (word) => word.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const topicLabel = (topic: string): string =>
  TOPIC_LABEL[topic as Topic] ?? spokenName(topic);

export const pageLabel = (page: string | null): string =>
  page ? spokenName(page) : 'Unknown';

export const toolLabel = (tool: string | null): string =>
  tool ? spokenName(tool) : 'Unknown action';

export const endLabel = (end: string | null): string =>
  end === null
    ? 'Being written now'
    : (END_LABEL[end as TurnEnd] ?? spokenName(end));

/** A day the API names (YYYY-MM-DD): it is a date, not a moment to convert. */
const dayText = (day: string, parts: Intl.DateTimeFormatOptions): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    ...parts,
    timeZone: 'UTC'
  });

/** For an axis, where there is little room. */
export const dayLabel = (day: string): string =>
  dayText(day, { month: 'short', day: 'numeric' });

/** With its year: a long range has the same day more than once. */
export const fullDayLabel = (day: string): string =>
  dayText(day, { month: 'short', day: 'numeric', year: 'numeric' });

/** An answer costs a fraction of a cent, which two decimals would hide. */
export function creditLabel(amount: number): string {
  return `$${amount > 0 && amount < 1 ? formatMoneyPrecise(amount) : formatMoney(amount)}`;
}

export function secondsLabel(seconds: number): string {
  if (seconds >= 60) return formatDuration(seconds);
  return `${seconds.toLocaleString(undefined, {
    maximumFractionDigits: seconds < 10 ? 1 : 0
  })} s`;
}

/** Answers that ended, how many did so in full, and how long those took. */
export function answersOf(endings: AssistantUsageStats['endings']) {
  const full = endings.find((row) => row.end === 'stop');
  return {
    ended: endings.reduce(
      (sum, row) => sum + (row.end === null ? 0 : row.messages),
      0
    ),
    full: full?.messages ?? 0,
    medianSeconds: full?.medianSeconds ?? null,
    p90Seconds: full?.p90Seconds ?? null
  };
}

export interface RankedRow {
  key: string;
  label: string;
  count: number;
}

/** The largest first, as they come, and the tail as one row. */
export function foldTail(
  rows: RankedRow[],
  keep: number,
  label: string
): RankedRow[] {
  if (rows.length <= keep + 1) return rows;
  const tail = rows.slice(keep);
  return [
    ...rows.slice(0, keep),
    {
      key: 'the-rest',
      label,
      count: tail.reduce((sum, row) => sum + row.count, 0)
    }
  ];
}
