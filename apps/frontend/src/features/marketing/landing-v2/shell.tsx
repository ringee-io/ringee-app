'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from 'react';
import { cx } from './copy';
import s from './landing.module.css';

type Shell = {
  demoOpen: boolean;
  openDemo: () => void;
  closeDemo: () => void;
};

const ShellContext = createContext<Shell | null>(null);

export function useShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('useShell must be used inside LandingShell');
  return shell;
}

/** Only one sample speaks at a time: a player that starts tells the others. */
export const AUDIO_EVENT = 'landing:audio';

export function announcePlayback(source: string) {
  window.dispatchEvent(new CustomEvent(AUDIO_EVENT, { detail: source }));
}

/**
 * The page root: the demo dialog's open state and the motion that brings each
 * block into focus as it scrolls into view. The page is light only.
 */
export function LandingShell({
  className,
  children
}: {
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const openDemo = useCallback(() => setDemoOpen(true), []);
  const closeDemo = useCallback(() => setDemoOpen(false), []);

  useLightDocument();
  useReveal(root);

  const value = useMemo(
    () => ({ demoOpen, openDemo, closeDemo }),
    [demoOpen, openDemo, closeDemo]
  );

  return (
    <ShellContext.Provider value={value}>
      <div ref={root} lang='en' className={cx(className, s.lp)}>
        {children}
      </div>
    </ShellContext.Provider>
  );
}

/**
 * The page is light only. Menus that render outside the page root, like Ask
 * AI, read the document's class, so the document is light while the page is
 * open, whatever the visitor's dashboard theme, and goes back as it was on the
 * way out.
 */
function useLightDocument() {
  useEffect(() => {
    const html = document.documentElement;
    const saved = {
      dark: html.classList.contains('dark'),
      scheme: html.style.colorScheme
    };
    // After the theme provider's own effect, which runs after this one.
    const frame = requestAnimationFrame(() => {
      html.classList.remove('dark');
      html.classList.add('light');
      html.style.colorScheme = 'light';
    });
    return () => {
      cancelAnimationFrame(frame);
      html.classList.toggle('dark', saved.dark);
      html.classList.toggle('light', !saved.dark);
      html.style.colorScheme = saved.scheme;
    };
  }, []);
}

/**
 * Blocks marked `data-rv` (its value is a base delay in ms) rise 18 px and come
 * into focus once, as they cross 90% of the screen; siblings follow 70 ms apart.
 * Section lines (`.rx`) draw from the centre. Whatever is already on screen when
 * the page wakes up stays as it is, and reduced motion hides nothing.
 */
function useReveal(root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const page = root.current;
    if (
      !page ||
      !('IntersectionObserver' in window) ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;

    const fold = window.innerHeight * 0.9;
    const below = (node: HTMLElement) =>
      node.getBoundingClientRect().top >= fold;
    const pending: HTMLElement[] = [];
    const order = new Map<Element | null, number>();

    page.querySelectorAll<HTMLElement>('[data-rv]').forEach((node) => {
      const k = order.get(node.parentElement) ?? 0;
      order.set(node.parentElement, k + 1);
      const base = Number(node.dataset.rv) || 0;
      node.style.setProperty('--rv-d', `${base + Math.min(k, 7) * 70}ms`);
      if (!below(node)) return;
      node.setAttribute('data-rv-wait', '');
      pending.push(node);
    });
    page.querySelectorAll<HTMLElement>(`.${s.rx}`).forEach((node) => {
      if (node.closest(`.${s.hero}`) || !below(node)) return;
      node.dataset.rx = 'wait';
      if (!pending.includes(node)) pending.push(node);
    });

    const reveal = (node: HTMLElement) => {
      observer.unobserve(node);
      if (node.dataset.rx === 'wait') node.dataset.rx = 'in';
      if (node.hasAttribute('data-rv-wait')) {
        node.removeAttribute('data-rv-wait');
        node.setAttribute('data-rv-in', '');
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) reveal(entry.target as HTMLElement);
      },
      { rootMargin: '0px 0px -10% 0px' }
    );
    pending.forEach((node) => observer.observe(node));
    // The last strip of the page never crosses that line: at the very end,
    // everything still waiting comes in.
    const end = () => {
      const { scrollHeight } = document.documentElement;
      if (window.scrollY + window.innerHeight >= scrollHeight - 4)
        pending.forEach(reveal);
    };
    window.addEventListener('scroll', end, { passive: true });

    return () => {
      window.removeEventListener('scroll', end);
      observer.disconnect();
      pending.forEach((node) => {
        node.removeAttribute('data-rv-wait');
        if (node.dataset.rx === 'wait') delete node.dataset.rx;
      });
    };
  }, [root]);
}

/** Adds `on` once a share of the element has scrolled into view. */
export function useSeen<T extends Element>(threshold: number) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (
      !('IntersectionObserver' in window) ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setSeen(true);
        observer.disconnect();
      },
      { threshold }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [threshold]);
  return [ref, seen] as const;
}
