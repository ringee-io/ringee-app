'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import type { Suggestion } from '../types';

/** Their day moves: what was worth asking a while ago may be done by now. */
const FRESH_MS = 90_000;

/** For when their day could not be read. */
const GENERAL: Suggestion[] = [
  { type: 'who_next' },
  { type: 'week' },
  { type: 'interested' },
  { type: 'abilities' }
];

/** What the person could ask now, from their own day. Null while it loads. */
export function useSuggestions(
  wanted: boolean,
  contactId: string | undefined
): Suggestion[] | null {
  const api = useApi();
  const [loaded, setLoaded] = useState<{
    contactId: string | undefined;
    at: number;
    items: Suggestion[];
  } | null>(null);
  const known = loaded?.contactId === contactId ? loaded : null;
  const knownAt = known?.at;

  useEffect(() => {
    if (!wanted || (knownAt && Date.now() - knownAt < FRESH_MS)) return;
    let left = false;
    const show = (items: Suggestion[]) => {
      if (!left) setLoaded({ contactId, at: Date.now(), items });
    };
    api
      .get<{ suggestions: Suggestion[] }>('/assistant/suggestions', {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        contactId
      })
      .then(
        ({ suggestions }) => show(suggestions),
        () => show(GENERAL)
      );
    return () => {
      left = true;
    };
  }, [api, contactId, knownAt, wanted]);

  return known?.items ?? null;
}
