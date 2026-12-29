'use client';

import { useEffect, useRef, useState } from 'react';
import { plainText } from '../lib/rich-text';
import { runningTurn, waitingActions } from '../lib/thread';
import type { Action, Turn } from '../types';

/** Something that ended while it was minimized, until it is opened. */
export type News =
  | { type: 'turn'; turnId: string }
  | { type: 'call'; action: Action };

/** What to tell when a turn ends: the whole answer, once. */
const answerOf = (turn: Turn) =>
  plainText(turn.replies.map((reply) => reply.text).join('\n')).trim();

/**
 * Watches for what ends: the turn that was working, an AI call that was going.
 * What had ended before this page was open is not news. `ended` is the last
 * turn that ended while watching, for a screen reader to be told.
 */
export function useNews(turns: readonly Turn[], seen: boolean) {
  const [news, setNews] = useState<News | null>(null);
  const [ended, setEnded] = useState<{ answer: string; waits: boolean } | null>(
    null
  );
  const wasWorking = useRef(false);
  const wereLive = useRef(new Set<string>());
  const inSight = useRef(seen);
  inSight.current = seen;

  useEffect(() => {
    if (seen) setNews(null);
  }, [seen]);

  useEffect(() => {
    const last = turns.at(-1);
    if (runningTurn(turns)) {
      wasWorking.current = true;
      setEnded(null);
    } else if (wasWorking.current) {
      wasWorking.current = false;
      if (last) {
        setEnded({
          answer: answerOf(last),
          waits: waitingActions([last], Date.now()).length > 0
        });
        if (!inSight.current) setNews({ type: 'turn', turnId: last.id });
      }
    }

    for (const action of turns.flatMap((turn) => turn.actions)) {
      if (!action.agentCall) continue;
      if (action.agentCall.live) wereLive.current.add(action.id);
      else if (wereLive.current.delete(action.id) && !inSight.current)
        setNews({ type: 'call', action });
    }
  }, [turns]);

  return { news, ended };
}
