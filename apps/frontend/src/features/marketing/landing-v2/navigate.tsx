'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  useCallback,
  useLayoutEffect,
  type ComponentProps,
  type MouseEvent
} from 'react';
import { localizedHref, marketingLocaleFromPath } from '../locale';
import { useMarketingLocale } from '../locale.client';
import { LANDING_REQUEST_URL, isLandingPath } from './paths';

/**
 * Moving between marketing pages without reloading: the light home and the
 * dark request page swap in place, and one fades into the other. The click
 * starts a view transition whose new state is the next page as it arrives,
 * already at its top (or at the section its link names); the arriving page
 * settles it. A browser without view transitions, or reduced motion, swaps
 * the pages without the fade.
 */

type Arrival = {
  /** The link's own fragment: the router may not have written it yet. */
  hash: string;
  settle: () => void;
  /** Once the fade is over, or at once without one. */
  done: Promise<unknown>;
};

export const motionReduced = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The longest the fade waits for the next page before it gives up. */
const ARRIVAL_WAIT = 2500;

let pending: Arrival | null = null;

export function useLandingNavigate() {
  const router = useRouter();
  return useCallback(
    (href: string) => {
      let settle = () => {};
      const arrived = new Promise<void>((resolve) => {
        settle = resolve;
      });
      const hash = href.includes('#') ? href.slice(href.indexOf('#')) : '';
      const go = () => router.push(href, { scroll: false });

      if (
        motionReduced() ||
        typeof document.startViewTransition !== 'function'
      ) {
        pending = { hash, settle, done: Promise.resolve() };
        go();
        return;
      }
      const transition = document.startViewTransition(() => {
        go();
        return Promise.race([
          arrived,
          new Promise<void>((resolve) => setTimeout(resolve, ARRIVAL_WAIT))
        ]);
      });
      pending = {
        hash,
        settle,
        done: transition.finished.catch(() => undefined)
      };
    },
    [router]
  );
}

/**
 * Runs in the arriving page before it paints: it starts at its top, or at
 * the section its link named, and lets the fade take its picture. With
 * `arriveAt`, it then glides down to that element, like the request form.
 */
export function useArrival(arriveAt?: string) {
  useLayoutEffect(() => {
    const arrival = pending;
    pending = null;
    if (!arrival) return;

    const target = arrival.hash
      ? document.getElementById(decodeURIComponent(arrival.hash.slice(1)))
      : null;
    if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
    arrival.settle();

    // Strict Mode's second run finds no arrival, so this is not cleaned up:
    // it is the one glide, and it does nothing once the page is gone.
    if (!arriveAt || target) return;
    void arrival.done.then(() =>
      setTimeout(() => glideTo(document.getElementById(arriveAt)), 120)
    );
  }, [arriveAt]);
}

/** Space left between the sticky header and the element a glide ends on. */
const GLIDE_GAP = 24;

/**
 * Scrolls smoothly until the element sits just under the sticky header. Its
 * place comes from layout, not from its box on screen, so an entrance still
 * moving it does not shift where the glide ends.
 */
export function glideTo(element: HTMLElement | null) {
  if (!element) return;
  let top = 0;
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.offsetParent as HTMLElement | null
  )
    top += node.offsetTop;
  const header = document.querySelector('header')?.offsetHeight ?? 0;
  window.scrollTo({
    top: Math.max(0, top - header - GLIDE_GAP),
    behavior: motionReduced() ? 'instant' : 'smooth'
  });
}

const modified = (event: MouseEvent) =>
  event.button !== 0 ||
  event.metaKey ||
  event.ctrlKey ||
  event.shiftKey ||
  event.altKey;

/**
 * A link to another marketing page. A link to a section of the same page
 * (`#…`) stays a plain anchor; a modified click opens a tab as usual.
 */
export function LandingLink({
  href,
  onClick,
  ...props
}: Omit<ComponentProps<'a'>, 'href'> & { href: string }) {
  const navigate = useLandingNavigate();
  const pathname = usePathname();
  const locale = useMarketingLocale();
  const target =
    marketingLocaleFromPath(href.split(/[?#]/, 1)[0]) === 'es'
      ? href
      : localizedHref(href, locale);
  const [destination] = target.split(/[?#]/, 1);
  // Crossing the Spanish URL boundary refreshes the document's locale.
  if (
    !isLandingPath(destination) ||
    marketingLocaleFromPath(pathname) !== marketingLocaleFromPath(destination)
  ) {
    const englishFallback =
      destination.startsWith('/') &&
      !destination.startsWith('//') &&
      destination !== LANDING_REQUEST_URL &&
      locale === 'es' &&
      marketingLocaleFromPath(destination) === 'en';
    return (
      <a href={target} onClick={onClick} {...props}>
        {props.children}
        {englishFallback && <small className='ml-1 opacity-70'>(EN)</small>}
      </a>
    );
  }

  const changesPage = pathname !== destination;
  return (
    <Link
      href={target}
      scroll={!changesPage}
      prefetch={false}
      onClick={(event) => {
        onClick?.(event);
        if (
          !changesPage ||
          event.defaultPrevented ||
          modified(event) ||
          props.target ||
          props.download
        )
          return;
        event.preventDefault();
        navigate(target);
      }}
      {...props}
    />
  );
}
