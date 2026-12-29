'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { isMeasuredPage } from '@ringee/frontend-shared/lib/analytics/pages';
import { marketingAttribution } from '@/features/marketing/attribution';

/**
 * PostHog Web Analytics pageviews (Stage 4B), for every measured route —
 * marketing, auth and dashboard — and from this one place only, so they never
 * double up with each other or with gtag/Ahrefs. The URL is sanitized before
 * it is sent: only campaign-attribution parameters survive. Renders nothing; a
 * no-op without `NEXT_PUBLIC_POSTHOG_KEY`.
 */
export function PostHogPageviews() {
  const pathname = usePathname();
  useEffect(() => {
    marketingAttribution();
    if (!process.env.NEXT_PUBLIC_POSTHOG_KEY || !isMeasuredPage(pathname))
      return;

    // Noted now: the SDK takes its time to load, and a visitor who clicks
    // through before it does landed on this page all the same.
    const view = { url: window.location.href, at: new Date() };
    let current = true;
    void import('@ringee/frontend-shared/lib/analytics/posthog').then(
      ({ capturePageview }) => {
        // Strict Mode runs this twice for one view, without leaving the page.
        if (current || window.location.pathname !== pathname)
          capturePageview(view);
      },
      () => undefined
    );
    return () => {
      current = false;
    };
  }, [pathname]);
  return null;
}
