'use client';

import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type RefObject
} from 'react';

/** Below this width the assistant opens as a sheet, not as a panel. */
const SHEET = '(max-width: 1023px)';

function watchSheet(onChange: () => void) {
  const query = window.matchMedia(SHEET);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export const useSheet = () =>
  useSyncExternalStore(
    watchSheet,
    () => window.matchMedia(SHEET).matches,
    () => false
  );

/** How wide the bar is, and the least that the open chat gets. */
const BAR = 560;

/**
 * The room to leave at each side of the page to be in the middle of the window.
 * The page has another middle, since the menu is only on one side. Where a
 * panel takes that place it stays as near as the bar fits beside it.
 */
export function sidesOf({
  left,
  right,
  window,
  covered,
  air
}: {
  /** Where the page starts and ends in the window. */
  left: number;
  right: number;
  /** How wide the window is, and how much of its right edge is covered. */
  window: number;
  covered: number;
  /** What is always free at the sides. */
  air: number;
}): { left: number; right: number } {
  const from = left + air;
  const to = Math.min(right, window - covered) - air;
  const spare = Math.max(0, to - from - BAR);
  // Twice as far as the window's middle is from this one: all on one side.
  const lean = Math.min(spare, Math.max(-spare, window - from - to));
  return {
    left: air + Math.max(0, lean),
    right: right - to + Math.max(0, -lean)
  };
}

/** Keeps those sides on the element while the menu and the panels move. */
export function useMiddle(
  ref: RefObject<HTMLElement | null>,
  { on, sheet }: { on: boolean; sheet: boolean }
) {
  // Before it is painted, or it would be seen moving over.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!on || !element) return;
    const { body, documentElement } = document;
    /** `DrawerEdge` says it on <body>. On a phone it covers the whole page. */
    const covered = () =>
      !sheet && body.dataset.rightDrawer === 'open'
        ? parseFloat(body.style.getPropertyValue('--right-drawer-width')) || 0
        : 0;
    const place = () => {
      const page = element.getBoundingClientRect();
      const sides = sidesOf({
        left: page.left,
        right: page.right,
        window: documentElement.clientWidth,
        covered: covered(),
        air: sheet ? 12 : 21
      });
      element.style.setProperty('--assistant-left', `${sides.left}px`);
      element.style.setProperty('--assistant-right', `${sides.right}px`);
    };
    place();
    const resizes = new ResizeObserver(place);
    resizes.observe(element);
    const drawers = new MutationObserver(place);
    drawers.observe(body, { attributeFilter: ['data-right-drawer'] });
    window.addEventListener('resize', place);
    return () => {
      resizes.disconnect();
      drawers.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [on, ref, sheet]);
}

/** The current time, again every `everyMs`; it stands still while null. */
export function useNow(everyMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (everyMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/**
 * While the sheet is open the page behind it is out of reach, for the keyboard
 * and for a screen reader too. Toasts stay: they are announced from outside.
 */
export function useOnlyThis(ref: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    if (!on || !ref.current) return;
    const silenced: Element[] = [];
    let node: Element = ref.current;
    while (node !== document.body && node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (
          sibling === node ||
          sibling.hasAttribute('inert') ||
          sibling.hasAttribute('aria-live')
        )
          continue;
        sibling.setAttribute('inert', '');
        silenced.push(sibling);
      }
      node = node.parentElement;
    }
    return () =>
      silenced.forEach((element) => element.removeAttribute('inert'));
  }, [on, ref]);
}

/**
 * The part of the window that the on-screen keyboard leaves free, so the sheet
 * stands on top of it instead of behind it.
 */
export function useFreeArea(on: boolean) {
  const [area, setArea] = useState<{ top: number; height: number } | null>(
    null
  );
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!on || !viewport) return;
    const measure = () =>
      setArea({ top: viewport.offsetTop, height: viewport.height });
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      setArea(null);
    };
  }, [on]);
  return area;
}
