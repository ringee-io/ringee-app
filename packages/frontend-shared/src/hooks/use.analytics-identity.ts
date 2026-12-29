"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useAuth } from "@clerk/nextjs";
import { useApi } from "./use.api";
import {
  analyticsEnabled,
  applyAnalyticsIdentity,
  awaitAnalyticsIdentity,
  clearAnalyticsIdentity,
  clearAnalyticsWorkspace,
  type AnalyticsIdentity,
} from "../lib/analytics/posthog";

/**
 * Keeps the PostHog identity in step with the session (Stage 4B): the same
 * internal user id the backend reports with, and the effective workspace as
 * the `workspace` group — re-read whenever the person or the active
 * organization changes, so every event carries the workspace it was captured
 * in. Until the new identity arrives, events wait for it rather than carry the
 * one being left. Mounted once, in the dashboard shell: when it unmounts, the
 * workspace ends with it, and the person goes on being themselves on the pages
 * outside. Signing out ends the person wherever it happens
 * (`AnalyticsSignOut`, under every Clerk provider).
 */
export function useAnalyticsIdentity(): void {
  const { isLoaded, isSignedIn, userId, orgId } = useAuth();
  const api = useApi();
  // The person whose identity was asked for last.
  const requestedFor = useRef<string | null>(null);

  // A layout effect: the workspace being left is cleared in the commit that
  // switches it, before any passive effect of that commit — the pages' own,
  // which run before this shell's — can capture an event with it. Each run's
  // `cancelled` drops the answer to an earlier run's request.
  useLayoutEffect(() => {
    if (!analyticsEnabled() || !isLoaded || !isSignedIn) return;
    // Somebody else signed in on this very page: what comes next is theirs,
    // even if their identity never arrives.
    if (requestedFor.current && requestedFor.current !== userId) {
      clearAnalyticsIdentity();
    }
    requestedFor.current = userId;
    awaitAnalyticsIdentity();
    let cancelled = false;
    api
      .get<AnalyticsIdentity>("/analytics/identity")
      .then((identity) => {
        if (!cancelled && identity?.distinctId && identity.workspace?.key) {
          applyAnalyticsIdentity(identity);
        }
      })
      .catch(() => {
        // Without an answer events go out without a workspace, once the wait
        // is over; nothing else changes.
      });
    return () => {
      cancelled = true;
    };
    // `api` is stable per session; the identity depends on who and where.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn, userId, orgId]);

  useEffect(
    () => () => {
      requestedFor.current = null;
      clearAnalyticsWorkspace();
    },
    [],
  );
}
