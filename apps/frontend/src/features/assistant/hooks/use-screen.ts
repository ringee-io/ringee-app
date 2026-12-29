'use client';

import {
  useEffect,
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
