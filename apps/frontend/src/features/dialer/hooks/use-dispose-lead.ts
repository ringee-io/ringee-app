'use client';

import { useCallback, useRef, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { useDialerAttemptStore } from '../store/dialer-attempt.store';
import { useDialerLeadStore } from '../store/dialer-lead.store';
import { useDialerSessionStore } from '../store/dialer-session.store';

export interface DisposeLeadInput {
  /** The disposition picked. The server resolves it within the campaign. */
  dispositionId?: string;
  /** Its code — what an older server resolves when it does not know ids. */
  dispositionCode: string;
  note?: string;
  /** `datetime-local` value; only read for a callback disposition. */
  callbackScheduledAt?: string;
  callbackNote?: string;
}

/**
 * The single path that writes a campaign disposition.
 *
 * The workspace submits a choice at hang-up or during wrap-up. The "close
 * after this lead" flag and attempt id are read from the store at submit
 * time, including a choice the agent made while the call was still running.
 */
export function useDisposeLead() {
  const api = useApi();
  const t = useTranslations('dialer.disposition');
  const tFollow = useTranslations('calls.automaticFollowUp');
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);

  const dispose = useCallback(
    async (input: DisposeLeadInput): Promise<boolean> => {
      const attemptId = useDialerAttemptStore.getState().attemptId;
      if (!attemptId || inFlight.current) return false;

      inFlight.current = true;
      setSubmitting(true);
      try {
        const result = await api.post<
          import('@ringee/dialer-ui/data/types').OutcomeAcceptance & {
            sessionClosed?: boolean;
          }
        >('/dialer/dispose', {
          callAttemptId: attemptId,
          dispositionId: input.dispositionId,
          dispositionCode: input.dispositionCode,
          note: input.note || undefined,
          ...(input.callbackScheduledAt
            ? {
                callbackScheduledAt: new Date(
                  input.callbackScheduledAt
                ).toISOString(),
                callbackNote: input.callbackNote || undefined,
                callbackTimezone:
                  Intl.DateTimeFormat().resolvedOptions().timeZone
              }
            : {}),
          // Decided server-side inside this same request: a progressive
          // campaign polls every 500ms, so ending the session from the
          // browser a moment later would already be one call too late.
          closeSession: useDialerSessionStore.getState().closeAfterLead
        });
        const followUp = result.followUp;
        if (followUp) {
          const blocked = followUp.state === 'blocked';
          const active = [
            'scheduled',
            'in_progress',
            'waiting',
            'recovering'
          ].includes(followUp.state);
          const next = followUp.nextActionAt
            ? `${tFollow(followUp.timingBasis === 'agreed' ? 'agreedTime' : 'policyTime')}: ${new Date(followUp.nextActionAt).toLocaleString()}`
            : (followUp.reason ?? '').replaceAll('_', ' ');
          const message = `${tFollow(blocked ? 'blocked' : active ? 'accepted' : 'stopped')}. ${followUp.objective}. ${next}`;
          if (blocked) toast.warning(message, { duration: 12000 });
          else toast.success(message);
        } else toast.success(t('saved'));
        // The server pushes where the session went over SSE. The answer to
        // this request is the fallback for when that event never arrives —
        // applied only while the screen is still on this attempt, because by
        // now the next lead may already be on it.
        if (useDialerAttemptStore.getState().attemptId === attemptId) {
          useDialerLeadStore.getState().clear();
          useDialerAttemptStore.getState().clear();
          if (result?.sessionClosed) {
            useDialerSessionStore.getState().clear();
          } else {
            useDialerSessionStore.getState().setStatus('ready');
          }
        }
        return true;
      } catch (err: any) {
        toast.error(err?.message || t('saveFailed'));
        return false;
      } finally {
        inFlight.current = false;
        setSubmitting(false);
      }
    },
    [api, t, tFollow]
  );

  return { dispose, submitting };
}
