'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import type { HistoryPhase } from './history-ui';

/**
 * One page of a history list and the counts over all of it, loaded together.
 * A request that a newer one overtook is dropped when it answers, so a slow
 * answer for an old filter never replaces the current one. What was loaded
 * for other paths reads as loading, so the render that asks for a new page
 * never takes the last page's rows for it.
 */
export function useHistoryPage<Row, Summary>({
  enabled,
  listPath,
  summaryPath,
  totalOf
}: {
  enabled: boolean;
  listPath: string;
  summaryPath: string;
  totalOf: (page: unknown) => number;
}) {
  const api = useApi();
  const paths = `${listPath}\n${summaryPath}`;
  const [state, setState] = useState<{
    /** The `paths` this result was loaded for. */
    paths: string | null;
    phase: HistoryPhase;
    rows: Row[];
    total: number;
    summary: Summary | null;
  }>({ paths: null, phase: 'loading', rows: [], total: 0, summary: null });
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);
  const count = useRef(totalOf);
  useEffect(() => {
    count.current = totalOf;
  }, [totalOf]);

  useEffect(() => {
    if (!enabled) return;
    const request = ++latest.current;
    const requested = `${listPath}\n${summaryPath}`;
    setState((current) => ({ ...current, paths: requested, phase: 'loading' }));
    Promise.all([
      api.get<{ data: Row[] }>(listPath),
      api.get<Summary>(summaryPath)
    ])
      .then(([page, summary]) => {
        if (request !== latest.current) return;
        setState({
          paths: requested,
          phase: 'ready',
          rows: page.data ?? [],
          total: count.current(page),
          summary
        });
      })
      .catch(() => {
        if (request !== latest.current) return;
        setState((current) => ({
          ...current,
          paths: requested,
          phase: 'error'
        }));
      });
  }, [api, enabled, listPath, summaryPath, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const { paths: loadedFor, ...result } = state;
  return {
    ...result,
    phase: loadedFor === paths ? result.phase : ('loading' as const),
    reload
  };
}

/**
 * What a filter popover offers, loaded when it opens and kept for as long as
 * the date range it was asked for stays the same.
 */
export function useHistoryOptions<T>(path: string) {
  const api = useApi();
  const [state, setState] = useState<{
    path: string | null;
    status: 'loading' | 'ready' | 'error';
    data: T | null;
  }>({ path: null, status: 'loading', data: null });
  const inFlight = useRef<string | null>(null);

  const load = useCallback(
    (force = false) => {
      if (!force) {
        if (inFlight.current === path) return;
        if (state.path === path && state.status === 'ready') return;
      }
      inFlight.current = path;
      setState((current) => ({ ...current, path, status: 'loading' }));
      api
        .get<T>(path)
        .then((data) => {
          if (inFlight.current !== path) return;
          inFlight.current = null;
          setState({ path, status: 'ready', data });
        })
        .catch(() => {
          if (inFlight.current !== path) return;
          inFlight.current = null;
          setState((current) => ({ ...current, path, status: 'error' }));
        });
    },
    [api, path, state.path, state.status]
  );

  const current = state.path === path;
  return {
    status: current ? state.status : ('loading' as const),
    data: current ? state.data : null,
    load,
    retry: () => load(true)
  };
}
