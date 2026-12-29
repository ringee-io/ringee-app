'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { contactOfTurn, runningTurn } from '../lib/thread';
import type { About, Suggestion, Turn } from '../types';

/**
 * Who the next message is about: whoever came up last, the contact whose page
 * they went to or the one the conversation just named. It can be taken off,
 * and stays off until somebody new comes up.
 */
export function useAbout(
  onPageId: string | undefined,
  turns: readonly Turn[],
  suggestions: readonly Suggestion[] | null
) {
  const [latest, setLatest] = useState<'page' | 'talk'>('page');
  const [removed, setRemoved] = useState<string | null>(null);

  const talked = useMemo(() => {
    for (const turn of [...turns].reverse()) {
      const contact = contactOfTurn(turn);
      if (contact)
        return { ...contact, key: `${turn.id}:${contact.contactId}` };
    }
    return null;
  }, [turns]);
  const talkedKey = talked?.key;
  const working = runningTurn(turns) !== null;

  useEffect(() => setLatest('page'), [onPageId]);
  useEffect(() => {
    // Only what is being said now: a conversation that is loaded again does
    // not outrank the page the person is looking at.
    if (talkedKey && working) setLatest('talk');
  }, [talkedKey, working]);

  const known = suggestions?.find(
    (item) => 'contactId' in item && item.contactId === onPageId
  );
  const page = onPageId
    ? {
        contactId: onPageId,
        name: known && 'name' in known ? known.name : null,
        key: `page:${onPageId}`
      }
    : null;
  const current = latest === 'talk' ? (talked ?? page) : (page ?? talked);
  const standing = current && current.key !== removed ? current : null;

  return {
    /** Sent with the message, also while its name is still loading. */
    contactId: standing?.contactId,
    about:
      standing?.name != null
        ? ({
            contactId: standing.contactId,
            name: standing.name,
            onPage: standing.contactId === onPageId
          } satisfies About)
        : null,
    remove: useCallback(() => setRemoved(current?.key ?? null), [current?.key]),
    /** Another conversation is on screen: it, or the page, decides again. */
    follow: useCallback((next: 'page' | 'talk') => {
      setLatest(next);
      setRemoved(null);
    }, [])
  };
}
