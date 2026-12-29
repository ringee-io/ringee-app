'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

/** What stays over the turn at the top, so it does not touch the edge. */
const AIR = 4;
/** Closer than this to where it was left counts as not having moved. */
const STILL = 6;

/**
 * Keeps the current turn in view while it grows: its question at the top and,
 * under it, as much of the answer as fits. Anybody who scrolls to read
 * something else is left alone until the next turn. `toEnd` goes to the bottom
 * instead, where something waits for them.
 */
export function useFollow(
  body: RefObject<HTMLElement | null>,
  {
    on,
    turnId,
    toEnd
  }: { on: boolean; turnId: string | undefined; toEnd: boolean }
) {
  const left = useRef(false);
  const placed = useRef(0);

  // Another turn, or something that has just come up: follow again.
  useLayoutEffect(() => {
    left.current = false;
  }, [on, turnId, toEnd]);

  useLayoutEffect(() => {
    const element = body.current;
    const content = element?.firstElementChild;
    if (!on || !element || !content) return;

    const place = () => {
      if (left.current) return;
      const end = element.scrollHeight - element.clientHeight;
      const turn = turnId
        ? element.querySelector(`[data-turn="${CSS.escape(turnId)}"]`)
        : null;
      const top = turn
        ? element.scrollTop +
          turn.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          AIR
        : 0;
      element.scrollTop = Math.max(0, toEnd ? end : Math.min(end, top));
      // Read back: the browser may round it.
      placed.current = element.scrollTop;
    };
    const onScroll = () => {
      left.current = Math.abs(element.scrollTop - placed.current) > STILL;
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(content);
    observer.observe(element);
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', onScroll);
    };
  }, [body, on, toEnd, turnId]);
}
