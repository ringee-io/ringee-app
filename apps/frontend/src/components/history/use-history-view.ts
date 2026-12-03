'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { isValidYmd, type DayRange } from './history-dates';

/** Rows per page the history screens offer. */
export const PAGE_SIZES = [5, 10, 20] as const;

/** What a history screen is showing: its range, search, filters, tab, page. */
export interface HistoryView<Tab extends string, Sort extends string> {
  range: DayRange;
  q: string;
  filters: Record<string, string>;
  /** What each filter value is called, for its chip. */
  filterLabels: Record<string, string>;
  tab: Tab;
  page: number;
  size: number;
  sort: Sort;
}

function restore<Tab extends string, Sort extends string>(
  raw: unknown,
  fallback: HistoryView<Tab, Sort>,
  tabs: readonly Tab[],
  sorts: readonly Sort[]
): HistoryView<Tab, Sort> {
  if (!raw || typeof raw !== 'object') return fallback;
  const saved = raw as Partial<HistoryView<Tab, Sort>>;
  const range = saved.range;
  const rangeOk =
    !!range &&
    ((range.from === '' && range.to === '') ||
      (isValidYmd(range.from) &&
        isValidYmd(range.to) &&
        range.from <= range.to));
  const filters =
    saved.filters && typeof saved.filters === 'object'
      ? Object.fromEntries(
          Object.entries(saved.filters).filter(
            ([, value]) => typeof value === 'string' && value !== ''
          )
        )
      : {};
  const labels =
    saved.filterLabels && typeof saved.filterLabels === 'object'
      ? saved.filterLabels
      : {};
  return {
    range: rangeOk ? range! : fallback.range,
    q: typeof saved.q === 'string' ? saved.q : '',
    filters,
    filterLabels: Object.fromEntries(
      Object.keys(filters).map((key) => [
        key,
        typeof labels[key] === 'string' ? labels[key]! : filters[key]!
      ])
    ),
    tab: tabs.includes(saved.tab as Tab) ? (saved.tab as Tab) : fallback.tab,
    page: Number.isSafeInteger(saved.page) && saved.page! > 0 ? saved.page! : 1,
    size: (PAGE_SIZES as readonly number[]).includes(saved.size as number)
      ? saved.size!
      : fallback.size,
    sort: sorts.includes(saved.sort as Sort)
      ? (saved.sort as Sort)
      : fallback.sort
  };
}

/**
 * A history screen's view, kept for the visit: leaving for another page and
 * coming back finds the same range, filters and page. It is kept per person
 * and workspace, so one organization's filters never apply in another.
 *
 * Every change but a page change goes back to the first page. `defaults`,
 * `tabs` and `sorts` describe the screen: pass module-level constants.
 */
export function useHistoryView<Tab extends string, Sort extends string>({
  kind,
  defaults,
  tabs,
  sorts
}: {
  kind: 'activities' | 'callbacks';
  defaults: () => HistoryView<Tab, Sort>;
  tabs: readonly Tab[];
  sorts: readonly Sort[];
}) {
  const { isLoaded, userId, orgId } = useAuth();
  const key = isLoaded
    ? `ringee:history:${kind}:${userId ?? 'signed-out'}:${orgId ?? 'personal'}`
    : null;
  const [view, setView] = useState<HistoryView<Tab, Sort>>(defaults);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let saved: unknown = null;
    try {
      saved = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
    } catch {
      saved = null;
    }
    setView(restore(saved, defaults(), tabs, sorts));
    setRestoredKey(key);
  }, [key, defaults, tabs, sorts]);

  useEffect(() => {
    if (!key || restoredKey !== key) return;
    try {
      window.sessionStorage.setItem(key, JSON.stringify(view));
    } catch {
      // Storage full or blocked: the view just is not kept.
    }
  }, [key, restoredKey, view]);

  const update = useCallback(
    (patch: Partial<HistoryView<Tab, Sort>>) =>
      setView((current) => ({ ...current, ...patch, page: patch.page ?? 1 })),
    []
  );

  return { view, update, ready: !!key && restoredKey === key };
}
