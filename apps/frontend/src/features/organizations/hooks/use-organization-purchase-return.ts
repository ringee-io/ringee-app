'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useOrganizationCreationStore } from '@ringee/frontend-shared/hooks/use-organization-creation';
import { celebratePayment } from '@ringee/frontend-shared/lib/celebrate-payment';

/** What the checkout's return URL carries (`StripeService`). */
const RETURN_PARAMS = ['payment', 'purchase', 'session_id', 'msg'];

/** One key per purchase celebrated in this browser, by its checkout session. */
const STORAGE_PREFIX = 'ringee:organization-purchase';

const CHECK_EVERY_MS = 2_000;
/** Half a minute. Stripe repeats a delivery that failed much later than that. */
const MAX_CHECKS = 15;

type Phase =
  /** Nothing was bought, or its return was already handled. */
  | 'idle'
  /** Just back from Stripe. */
  | 'returned'
  /** Asking for the plan. It is normally there by now, so nothing says so. */
  | 'checking'
  /** It is not there yet. */
  | 'confirming'
  /** It is taking longer than it is worth waiting for on screen. */
  | 'delayed'
  /** The organization can be created. */
  | 'ready';

function isPurchaseReturn(url: URL): boolean {
  return (
    url.searchParams.get('payment') === 'success' &&
    url.searchParams.get('purchase') === 'organization'
  );
}

/**
 * The browser's history keeps the return URL. Opened again after its plan was
 * used, it would announce a payment nobody is making: only the first return of
 * each purchase counts.
 */
function isFirstReturn(session: string | null): boolean {
  if (!session) return true;
  const key = `${STORAGE_PREFIX}:${session}`;
  try {
    if (localStorage.getItem(key) !== null) return false;
    localStorage.setItem(key, new Date().toISOString());
  } catch {
    // Storage unavailable: every return counts.
  }
  return true;
}

/**
 * The buyer of an Organization plan is back from Stripe: celebrates the
 * payment and opens the step that is left, creating the organization.
 *
 * The plan reaches Ringee by webhook, which may land after the buyer does. An
 * organization created before it would be left without its plan, so the API has
 * to confirm the plan first.
 */
export function useOrganizationPurchaseReturn({
  title,
  description
}: {
  /** The toast that announces the payment. */
  title: string;
  description: string;
}) {
  const api = useApi();
  const hasPlan = useOrganizationCreationStore((state) => state.hasPlan);
  const loadPlan = useOrganizationCreationStore((state) => state.loadPlan);
  const openDialog = useOrganizationCreationStore((state) => state.openDialog);
  const [phase, setPhase] = useState<Phase>('idle');

  useEffect(() => {
    if (isPurchaseReturn(new URL(window.location.href))) setPhase('returned');
  }, []);

  // One render after the mount: Next's router takes over `history` in an
  // effect of its own, and would bring back a URL cleaned before that.
  useEffect(() => {
    if (phase !== 'returned') return;
    const url = new URL(window.location.href);
    const first = isFirstReturn(url.searchParams.get('session_id'));
    for (const param of RETURN_PARAMS) url.searchParams.delete(param);
    window.history.replaceState(null, '', url);
    if (first) celebratePayment(title, description);
    setPhase(first ? 'checking' : 'idle');
  }, [phase, title, description]);

  const waiting = phase === 'checking' || phase === 'confirming';
  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checks = 0;

    const check = async () => {
      checks += 1;
      // An API that cannot answer has not confirmed anything: ask again.
      const arrived = await loadPlan(api).catch(() => false);
      if (cancelled) return;
      if (arrived) {
        setPhase('ready');
      } else if (checks >= MAX_CHECKS) {
        setPhase('delayed');
      } else {
        setPhase('confirming');
        timer = setTimeout(() => void check(), CHECK_EVERY_MS);
      }
    };
    void check();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waiting, api, loadPlan]);

  // The first answer opens the dialog, on the form or on the wait for it. Only
  // the first: closing it while the plan is awaited is respected.
  const answered =
    phase === 'confirming' || phase === 'delayed' || phase === 'ready';
  useEffect(() => {
    if (answered) openDialog();
  }, [answered, openDialog]);

  return {
    /** What the form is waiting for, if anything. */
    awaiting:
      !hasPlan && (phase === 'confirming' || phase === 'delayed')
        ? phase
        : null,
    retry: useCallback(() => setPhase('confirming'), [])
  };
}
