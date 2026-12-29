'use client';

import { useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';

/**
 * Ends the PostHog identity when nobody is signed in, so the next visitor of
 * this browser is not taken for the last one. Mounted with every Clerk
 * provider: that is where people sign out, and `/auth/sign-in`, where each of
 * those exits leads, is under one too — so it also catches a session that
 * ended on its own. Renders nothing.
 */
export function AnalyticsSignOut() {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_POSTHOG_KEY || !isLoaded || isSignedIn) return;
    void import('@ringee/frontend-shared/lib/analytics/posthog').then(
      ({ clearAnalyticsIdentity }) => clearAnalyticsIdentity(),
      () => undefined
    );
  }, [isLoaded, isSignedIn]);
  return null;
}
