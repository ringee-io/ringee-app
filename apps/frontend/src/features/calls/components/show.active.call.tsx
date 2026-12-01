'use client';
import { getCallDestination, isValidPhoneNumber } from '@ringee/dialer-core';

import { useCall } from '../hooks/use.call';
import { ActiveCallModal } from './active.call.modal';
import { FrontendDialerProvider } from './dialer-provider';
import { useTelnyxStore } from '../store/telnyx.store';
import { useCallStore } from '../store/call.store';
import { useFreeTrialTimer } from '../hooks/use.free.trial.timer';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { useDialerSessionStore } from '@/features/dialer/store/dialer-session.store';
import { useCallIdBySession } from '@/features/transcription';
import { useTranslations } from 'next-intl';
import { useDial } from '../hooks/use.dial';
import { IncomingCall } from './incoming.call';

export function ShowActiveCall() {
  const t = useTranslations('calls.activeCallStatus');
  const dialerSessionId = useDialerSessionStore((s) => s.sessionId);
  const { activeCall, setActiveCall } = useTelnyxStore();
  const queue = useTelnyxStore((s) => s.queue);
  const { dial } = useDial();
  const {
    postCallPhase,
    callPhoneNumber,
    callContactId,
    callContactName,
    reset,
    setCallContact,
    setCallPhoneNumber
  } = useCallStore();
  const api = useApi();
  const {
    isMuted,
    isOnHold,
    isRecording,
    isRecordingLoading,
    handleHangup,
    handleHold,
    handleMute,
    handleRecord,
    handleSendDTMF
  } = useCall(activeCall);

  const { isFreeTrialCall, remainingSeconds, totalSeconds } = useFreeTrialTimer(
    activeCall,
    handleHangup
  );

  // Contact resolution from phone number
  const [contactId, setContactId] = useState<string | null>(null);
  const [contactName, setContactName] = useState<string | undefined>(undefined);
  const resolvedNumberRef = useRef<string | null>(null);

  // The Ringee callId is created server-side from the call.initiated webhook,
  // so the WebRTC client only knows the Telnyx session id. Resolve the callId
  // from it (same mapping the recording feature uses); until then, or when the
  // session finds nothing (an external carrier's call), use the id the dial or
  // the answer put in the store. Derived, not copied: the same call keeps it
  // into the wrap-up, and a new call never shows the previous call's.
  const telnyxSessionId = (activeCall as any)?.telnyxIDs?.telnyxSessionId as
    | string
    | undefined;
  const resolvedCallId = useCallIdBySession(telnyxSessionId);
  const storeCallId = useCallStore((s) => s.callId);
  const callId = resolvedCallId ?? storeCallId;

  // Who is on the other end. An inbound leg's destination is our own side of
  // the line — the number that was called, or the credential a transfer rang —
  // so an inbound call is matched on the caller recorded when it was answered.
  const inbound = activeCall?.direction === 'inbound';
  const logicalDestination = inbound
    ? callPhoneNumber
    : getCallDestination(activeCall);
  useEffect(() => {
    const destNumber = logicalDestination;
    if (!destNumber || resolvedNumberRef.current === destNumber) return;

    resolvedNumberRef.current = destNumber;
    setContactId(null);
    setContactName(undefined);
    // Kept in the store because the post-call voicemail drop places a brand
    // new leg, long after the WebRTC call object is gone.
    setCallPhoneNumber(destNumber);

    if (inbound) {
      // The server named the caller's saved contact when the call rang.
      if (callContactId) {
        setContactId(callContactId);
        setContactName(callContactName || undefined);
        return;
      }
      // A withheld or unparseable caller id is not a number to save.
      if (!isValidPhoneNumber(destNumber)) return;
    }

    // Find or create contact by phone number
    api
      .post<{ id: string; name?: string }>('/contacts/find-or-create', {
        phoneNumber: destNumber
      })
      .then((contact) => {
        // A slower lookup for a previous call must not label the current one.
        if (resolvedNumberRef.current !== destNumber) return;
        setContactId(contact.id);
        setContactName(contact.name || undefined);
      })
      .catch(() => {
        // Silently fail - contactId will remain null
      });
  }, [
    logicalDestination,
    inbound,
    callContactId,
    callContactName,
    api,
    setCallPhoneNumber
  ]);

  // Sync resolved contact into the call store for post-call phase
  useEffect(() => {
    if (contactId) {
      setCallContact(contactId, contactName || null);
    }
  }, [contactId, contactName, setCallContact]);

  // Reset resolved number when call ends
  useEffect(() => {
    if (!activeCall && !postCallPhase) {
      resolvedNumberRef.current = null;
      setContactId(null);
      setContactName(undefined);
    }
  }, [activeCall, postCallPhase]);

  const handlePostCallClose = useCallback(() => {
    setActiveCall(null);
    reset();
  }, [setActiveCall, reset]);

  const statusText = isRecording
    ? t('recording')
    : activeCall?.state === 'active'
      ? t('connected')
      : t('connecting');

  // Don't show the global call modal when a dialer session is active —
  // the campaign agent workspace handles the call UI.
  if (dialerSessionId) return null;

  const isOpen = !!activeCall || postCallPhase;

  return (
    <FrontendDialerProvider>
      <ActiveCallModal
        open={isOpen}
        isMuted={isMuted}
        isOnHold={isOnHold}
        isRecording={isRecording}
        isRecordingLoading={isRecordingLoading}
        isFreeTrialCall={isFreeTrialCall}
        freeTrialRemainingSeconds={remainingSeconds}
        freeTrialTotalSeconds={totalSeconds}
        onClose={handleHangup}
        number={logicalDestination || '+CALL'}
        contactName={contactName}
        statusText={statusText}
        isConnected={activeCall?.state === 'active'}
        onHangup={handleHangup}
        onToggleHold={handleHold}
        onToggleMute={async () => await handleMute(!isMuted)}
        onToggleRecording={async () => await handleRecord(!isRecording)}
        onSendDTMF={handleSendDTMF}
        remoteStream={activeCall?.remoteStream ?? null}
        isPostCall={postCallPhase}
        onPostCallClose={handlePostCallClose}
        onRedial={
          logicalDestination && isValidPhoneNumber(logicalDestination)
            ? async () => {
                await dial(logicalDestination);
              }
            : undefined
        }
        incomingCall={
          postCallPhase && queue.length ? (
            <div className='flex shrink-0 flex-col gap-2' aria-live='polite'>
              {queue.map((incoming) => (
                <IncomingCall
                  key={incoming.id}
                  call={incoming}
                  api={api}
                  inline
                  onClose={() => {}}
                />
              ))}
            </div>
          ) : null
        }
        contactId={contactId}
        callId={callId}
      />
    </FrontendDialerProvider>
  );
}
