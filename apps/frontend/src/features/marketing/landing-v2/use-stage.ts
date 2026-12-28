'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { glideTo } from './navigate';

/** How long a panel takes to leave before the next one comes in. */
const LEAVE_MS = 160;
const GLIDE_MS = 620;

export const motionReduced = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * One box that shows a panel at a time. The panel on show leaves, the box
 * glides from its height to the next one's, and the next one comes in; `shown`
 * is the panel to render, a moment behind `step`. When the top of the card
 * around it has been scrolled past, the card is brought back under the header.
 */
export function useStage<Step extends string>(step: Step) {
  const box = useRef<HTMLDivElement>(null);
  const height = useRef<number | null>(null);
  const [shown, setShown] = useState(step);
  const [moved, setMoved] = useState(false);
  const leaving = shown !== step;

  useEffect(() => {
    if (!leaving) return;
    // Panels start at the top of the card: get there while this one leaves.
    const card = box.current?.parentElement;
    const header = document.querySelector('header')?.offsetHeight ?? 0;
    if (card && card.getBoundingClientRect().top < header) glideTo(card);

    const swap = () => {
      height.current = box.current?.offsetHeight ?? null;
      setMoved(true);
      setShown(step);
    };
    const timer = setTimeout(swap, motionReduced() ? 0 : LEAVE_MS);
    return () => clearTimeout(timer);
  }, [step, leaving]);

  useLayoutEffect(() => {
    const element = box.current;
    const from = height.current;
    height.current = null;
    if (!element || from === null) return;

    const to = element.offsetHeight;
    if (motionReduced() || from === to) return;
    element.style.overflowY = 'clip';
    const glide = element.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      { duration: GLIDE_MS, easing: 'cubic-bezier(0.4, 0, 0.1, 1)' }
    );
    glide.onfinish = () => {
      element.style.overflowY = '';
    };
    return () => {
      glide.cancel();
      element.style.overflowY = '';
    };
  }, [shown]);

  /** The attributes of one panel, for the stylesheet to move it. */
  const panel = (name: Step) => ({
    hidden: shown !== name,
    'data-leaving': leaving || undefined,
    'data-moved': moved || undefined
  });

  return { box, shown, panel };
}
