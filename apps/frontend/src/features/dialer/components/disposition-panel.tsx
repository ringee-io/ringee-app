'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDialerAttemptStore } from '../store/dialer-attempt.store';
import { useDialerSessionStore } from '../store/dialer-session.store';
import { useDialerLeadStore } from '../store/dialer-lead.store';
import { useDisposeLead } from '../hooks/use-dispose-lead';
import { shortcutAllowed } from '@ringee/frontend-shared/lib/shortcuts';
import { DispositionGrid } from './disposition-grid';
import { VoicemailDropSlot } from '@/features/voicemail';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Textarea } from '@ringee/frontend-shared/components/ui/textarea';
import { Label } from '@ringee/frontend-shared/components/ui/label';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { BookMeetingForm } from '@/features/calls/components/book-meeting.form';
import { Loader2, Calendar, Voicemail, Check } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

/** A `Date` as the value a `datetime-local` input holds, in local time. */
function toLocalInput(date: Date): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const CALLBACK_PRESETS = [
  'inOneHour',
  'tomorrowMorning',
  'nextMonday'
] as const;
type CallbackPreset = (typeof CALLBACK_PRESETS)[number];

/** The usual "call me back …" answers, one click each, in the agent's time. */
function presetDate(preset: CallbackPreset, now = new Date()): Date {
  const date = new Date(now);
  if (preset === 'inOneHour') {
    date.setMinutes(date.getMinutes() + 60);
    // Round up to the next five minutes: nobody books 14:37.
    date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
    return date;
  }
  const daysAhead =
    preset === 'tomorrowMorning' ? 1 : (8 - date.getDay()) % 7 || 7;
  date.setDate(date.getDate() + daysAhead);
  date.setHours(9, 0, 0, 0);
  return date;
}

interface DispositionSlots {
  outcomes: ReactNode;
  notes: ReactNode;
  scheduling: ReactNode;
  submit: ReactNode;
  busy: boolean;
  hasPendingOutcome: boolean;
  contactRefreshKey: number;
}

/** One draft and write path, laid out across the workspace's band, script and footer. */
export function DispositionPanel({
  callId,
  children
}: {
  callId: string | null;
  children: (slots: DispositionSlots) => ReactNode;
}) {
  const t = useTranslations('dialer.disposition');
  const tFollow = useTranslations('calls.automaticFollowUp');
  const tVoicemail = useTranslations('voicemail');
  const tWorkspace = useTranslations('calls.workspace');
  const attemptId = useDialerAttemptStore((s) => s.attemptId);
  const dispositionRequired = useDialerAttemptStore(
    (s) => s.dispositionRequired
  );
  const availableDispositions = useDialerAttemptStore(
    (s) => s.availableDispositions
  );
  const callStatus = useDialerAttemptStore((s) => s.callStatus);
  const status = useDialerSessionStore((s) => s.status);
  const closeAfterLead = useDialerSessionStore((s) => s.closeAfterLead);

  const currentLead = useDialerLeadStore((s) => s.currentLead);

  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [callbackDate, setCallbackDate] = useState('');
  const [callbackNote, setCallbackNote] = useState('');
  const [showVoicemail, setShowVoicemail] = useState(false);
  const [voicemailSent, setVoicemailSent] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [bookingPending, setBookingPending] = useState(false);
  const [contactRefreshKey, setContactRefreshKey] = useState(0);
  const pendingOperation = useRef<'booking' | 'saving' | null>(null);
  const { dispose, submitting } = useDisposeLead();
  const busy = submitting || bookingPending;
  const leadId = currentLead?.id ?? null;

  const selectedDispo = availableDispositions.find(
    (d) => d.code === selectedCode
  );
  const showCallbackFields =
    selectedDispo?.triggersCallback && !selectedDispo.automaticFollowUp;

  function resetForm() {
    setSelectedCode(null);
    setNote('');
    setCallbackDate('');
    setCallbackNote('');
    setShowVoicemail(false);
    setVoicemailSent(false);
    setSaveFailed(false);
  }

  async function handleSubmit() {
    if (!attemptId || !selectedCode || pendingOperation.current) return;
    // A choice never ends a live call or moves the queue under it.
    if (callLive) return;
    if (showCallbackFields && !callbackDate) {
      toast.error(t('callbackRequired'));
      return;
    }
    pendingOperation.current = 'saving';
    setSaveFailed(false);
    try {
      const saved = await dispose({
        dispositionId: selectedDispo?.id,
        dispositionCode: selectedCode,
        note,
        ...(showCallbackFields && callbackDate
          ? { callbackScheduledAt: callbackDate, callbackNote }
          : {})
      });
      if (!saved && useDialerAttemptStore.getState().attemptId === attemptId) {
        setSaveFailed(true);
      }
      // Only the next lead resets the draft. A late response for this attempt
      // must not clear notes already being written for the next one.
    } finally {
      pendingOperation.current = null;
    }
  }

  // Preview notes belong to the lead too, before its attempt has been created.
  useEffect(() => {
    resetForm();
  }, [leadId]);

  function onBookingPendingChange(pending: boolean) {
    if (pending && pendingOperation.current) return false;
    pendingOperation.current = pending ? 'booking' : null;
    setBookingPending(pending);
    return true;
  }

  // Read by the call-ended effect below, which fires on one transition and has
  // to see these as they are at that instant without re-running as they change.
  const latest = useRef({
    selectedCode,
    callbackDate,
    showCallbackFields,
    handleSubmit
  });
  latest.current = {
    selectedCode,
    callbackDate,
    showCallbackFields,
    handleSubmit
  };

  // The call just ended. An outcome the agent already picked while talking is
  // saved right here, so the dialer moves straight to the next lead. Anything
  // still missing — no outcome, or a callback without its date — leaves the
  // form up and the session waiting for the agent, which is the point.
  const settledAttemptRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      (callStatus !== 'ended' && !dispositionRequired) ||
      !attemptId ||
      bookingPending
    )
      return;
    if (settledAttemptRef.current === attemptId) return;
    settledAttemptRef.current = attemptId;

    const { selectedCode, callbackDate, showCallbackFields, handleSubmit } =
      latest.current;
    if (!selectedCode) return;
    if (showCallbackFields && !callbackDate) return;
    void handleSubmit();
  }, [callStatus, dispositionRequired, attemptId, bookingPending]);

  // Show the panel from the moment the call is under way — dialing, ringing,
  // live, or over — so the agent can pick the outcome while they are still
  // talking. It stays up after the call until the disposition is saved.
  const callActive =
    callStatus === 'dialing' ||
    callStatus === 'ringing' ||
    callStatus === 'answered' ||
    callStatus === 'in_call';

  // `dispositionRequired` is the backend saying the call is over; trust it over
  // a WebRTC state that never arrived, or a missed hangup would leave the
  // agent looking at a form they cannot submit.
  const callLive = callActive && !dispositionRequired;

  const showPanel =
    availableDispositions.length > 0 &&
    attemptId != null &&
    // Anything past `created` means a call for this lead is under way or done.
    // `dispositionRequired` and `wrap_up` are kept as a backstop for the case
    // where the backend asks for an outcome before a WebRTC state reached us.
    (dispositionRequired ||
      status === 'wrap_up' ||
      (callStatus !== null && callStatus !== 'created'));

  // 1–9 picks an outcome (during the call too — it is saved at hang-up), and
  // Enter saves it once the call is over. Neither ever ends the call.
  useEffect(() => {
    if (!showPanel || busy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^[1-9]$/.test(event.key)) {
        if (!shortcutAllowed(event, 'digit')) return;
        const option = availableDispositions[Number(event.key) - 1];
        if (!option) return;
        event.preventDefault();
        setSelectedCode(option.code);
        return;
      }
      if (event.key === 'Enter') {
        if (!shortcutAllowed(event, 'activation')) return;
        if (!latest.current.selectedCode || callLive || submitting) return;
        event.preventDefault();
        void latest.current.handleSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showPanel, availableDispositions, callLive, submitting, busy]);

  const outcomes = showPanel ? (
    <div className='bg-card shrink-0 border-b px-4 py-3'>
      <div className='mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1'>
        <h2 className='text-sm font-semibold'>{tWorkspace('selectOutcome')}</h2>
        <p className='text-muted-foreground text-xs'>
          {callLive ? t('pickWhileTalking') : t('pickToContinue')}
        </p>
      </div>
      <DispositionGrid
        dispositions={availableDispositions}
        selectedCode={selectedCode}
        onSelect={(d) => setSelectedCode(d.code)}
        disabled={busy}
        showShortcuts
        className='grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]'
      />
      {showCallbackFields ? (
        <fieldset
          disabled={busy}
          className='bg-background mt-3 grid gap-3 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)]'
        >
          <legend className='sr-only'>{t('scheduleCallback')}</legend>
          <div className='space-y-2'>
            <p className='flex items-center gap-2 text-xs font-medium'>
              <Calendar className='size-4' />
              {t('scheduleCallback')}
            </p>
            <div className='flex flex-wrap gap-1.5'>
              {CALLBACK_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  type='button'
                  variant='outline'
                  size='sm'
                  className='min-h-11 cursor-pointer px-2 text-xs'
                  onClick={() =>
                    setCallbackDate(toLocalInput(presetDate(preset)))
                  }
                >
                  {t(`presets.${preset}`)}
                </Button>
              ))}
            </div>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='callback-date' className='text-xs'>
              {t('dateTime')}
            </Label>
            <Input
              id='callback-date'
              type='datetime-local'
              className='h-11'
              min={toLocalInput(new Date())}
              value={callbackDate}
              onChange={(e) => setCallbackDate(e.target.value)}
              aria-describedby='callback-timezone'
            />
            <p id='callback-timezone' className='text-muted-foreground text-xs'>
              {Intl.DateTimeFormat()
                .resolvedOptions()
                .timeZone.replaceAll('_', ' ')}
            </p>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='callback-note' className='text-xs'>
              {t('callbackNote')}
            </Label>
            <Textarea
              id='callback-note'
              placeholder={t('callbackPlaceholder')}
              value={callbackNote}
              onChange={(e) => setCallbackNote(e.target.value)}
              rows={2}
            />
          </div>
        </fieldset>
      ) : null}
    </div>
  ) : null;

  const notes = (
    <div className='bg-card shrink-0 space-y-2 border-t px-4 py-3'>
      <div className='flex flex-wrap items-center justify-between gap-1'>
        <Label htmlFor='dispo-note' className='text-xs font-medium'>
          {tWorkspace('callNotes')}
        </Label>
        <span className='text-muted-foreground text-xs'>
          {tWorkspace('notesHint')}
        </span>
      </div>
      <Textarea
        id='dispo-note'
        placeholder={tWorkspace('notesPlaceholder')}
        value={note}
        readOnly={busy}
        onChange={(e) => {
          if (!pendingOperation.current) setNote(e.target.value);
        }}
        disabled={!currentLead}
        className='bg-background min-h-16 resize-none text-base sm:text-sm'
        rows={2}
      />
    </div>
  );

  const scheduling = currentLead ? (
    <div className='space-y-5 p-4'>
      <BookMeetingForm
        key={currentLead.id}
        contactId={currentLead.contact.id}
        callId={callId}
        layout='workspace'
        disabled={submitting}
        onPendingChange={onBookingPendingChange}
        onBooked={() => setContactRefreshKey((value) => value + 1)}
        onCancel={() => {}}
      />
      {showPanel && currentLead.contact.phoneNumber ? (
        <div className='border-t pt-4'>
          {voicemailSent ? (
            <p
              role='status'
              className='text-muted-foreground flex items-center gap-2 text-xs'
            >
              <Check className='size-4' />
              {tVoicemail('sent')}
            </p>
          ) : showVoicemail ? (
            <VoicemailDropSlot
              phoneNumber={currentLead.contact.phoneNumber}
              contactId={currentLead.contact.id}
              source='campaign'
              destinationLabel={
                currentLead.contact.name || currentLead.contact.phoneNumber
              }
              onSent={() => {
                setVoicemailSent(true);
                setShowVoicemail(false);
                toast.success(tVoicemail('sent'));
              }}
              onCancel={() => setShowVoicemail(false)}
            />
          ) : (
            <Button
              type='button'
              variant='outline'
              disabled={busy || callLive}
              className='min-h-11 w-full cursor-pointer justify-start'
              onClick={() => setShowVoicemail(true)}
            >
              <Voicemail className='size-4' />
              {tVoicemail('title')}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  ) : (
    <p className='text-muted-foreground p-6 text-center text-sm'>
      {tWorkspace('noCalendar')}
    </p>
  );

  const submit = showPanel ? (
    <div className='max-sm:w-full'>
      <Button
        className='disabled:bg-muted disabled:text-muted-foreground h-11 w-full cursor-pointer bg-emerald-700 px-5 text-white hover:bg-emerald-800 disabled:opacity-100 sm:w-auto'
        disabled={
          !selectedCode ||
          busy ||
          callLive ||
          (!!showCallbackFields && !callbackDate)
        }
        onClick={() => void handleSubmit()}
        aria-keyshortcuts='Enter'
        title={t('shortcutsHint')}
      >
        {submitting ? (
          <Loader2 className='size-4 animate-spin motion-reduce:animate-none' />
        ) : null}
        {submitting
          ? tFollow('preparing')
          : callLive
            ? t('submitOnHangup')
            : t(closeAfterLead ? 'submitStop' : 'submitNext')}
        {!callLive && selectedCode && !busy ? (
          <kbd className='ml-1 rounded border border-current/30 px-1 font-mono text-[10px]'>
            Enter
          </kbd>
        ) : null}
      </Button>
      {saveFailed ? (
        <p role='alert' className='text-destructive mt-1 max-w-sm text-xs'>
          {tWorkspace('saveFailed')}
        </p>
      ) : null}
    </div>
  ) : null;

  return children({
    outcomes,
    notes,
    scheduling,
    submit,
    busy,
    hasPendingOutcome:
      !!attemptId && (showPanel || dispositionRequired || status === 'wrap_up'),
    contactRefreshKey
  });
}
