'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatForDisplay } from '@ringee/dialer-core/phone';
import { parseYmd, type DayRange } from './history-dates';

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * How the history screens write dates, times, lengths and numbers: in the
 * viewer's language and time zone, so a callback at 10:30 reads as their
 * 10:30. Formatting runs in the browser, once the data has loaded there
 * (`next-intl` itself formats in UTC).
 */
export function useHistoryFormat() {
  const locale = useLocale();
  const t = useTranslations('common.history');

  return useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, {
      hour: 'numeric',
      minute: '2-digit'
    });
    const day = (date: Date, withYear: boolean) =>
      new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        ...(withYear ? { year: 'numeric' } : {})
      }).format(date);
    const dayOf = (date: Date) => {
      const now = new Date();
      if (sameDay(date, now)) return t('today');
      return day(date, date.getFullYear() !== now.getFullYear());
    };
    const readZone = (style: 'longGeneric' | 'shortOffset') => {
      try {
        return (
          new Intl.DateTimeFormat(locale, { timeZoneName: style })
            .formatToParts(new Date())
            .find((part) => part.type === 'timeZoneName')?.value ?? null
        );
      } catch {
        return null;
      }
    };
    const zoneName =
      readZone('longGeneric') ??
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zoneOffset = readZone('shortOffset');
    const zone =
      zoneOffset && zoneOffset !== zoneName
        ? `${zoneName} (${zoneOffset})`
        : zoneName;

    return {
      /** "Today · 10:22 AM", "Nov 3 · 4:12 PM": a row's moment. */
      when: (date: Date) => `${dayOf(date)} · ${time.format(date)}`,
      /** "Today, 10:30 AM": the same moment, in a sentence. */
      whenLong: (date: Date) => `${dayOf(date)}, ${time.format(date)}`,
      /** "Oct 30 – Nov 5, 2026", "Nov 5, 2026", "All dates". */
      range: (range: DayRange) => {
        if (!range.from || !range.to) return t('dates.all');
        const from = parseYmd(range.from);
        const to = parseYmd(range.to);
        if (range.from === range.to) return day(from, true);
        return `${day(from, from.getFullYear() !== to.getFullYear())} – ${day(to, true)}`;
      },
      /** 4:58 — minutes and seconds. */
      duration: (seconds: number | null | undefined) => {
        const total = Math.max(0, Math.round(seconds ?? 0));
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
      },
      /** 60m, 2h 5m — talk time. */
      talkTime: (seconds: number) => {
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) return t('minutes', { minutes });
        return t('hoursMinutes', {
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60
        });
      },
      phone: (value: string | null | undefined) =>
        value ? formatForDisplay(value) : '',
      /** "Pacific Time (GMT-8)": where the times on screen are. */
      zone,
      /** "Pacific Time". */
      zoneName
    };
  }, [locale, t]);
}

export type HistoryFormat = ReturnType<typeof useHistoryFormat>;
