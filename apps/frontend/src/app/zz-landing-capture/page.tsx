'use client';

// TEMPORARY landing capture (Bitácora portada-bn hero crop) — delete with its
// .next output when done. Every /api request is answered here: nothing reaches
// the backend, Telnyx or a calendar.
import { useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import ClerkAppProvider from '@/components/layout/clerk-app-provider';
import {
  ActiveCallModal,
  DialerProvider,
  type DialerSlots
} from '@ringee/dialer-ui';
import {
  DEFAULT_WORKSPACE_LABELS,
  type DialerWorkspaceLabels
} from '@ringee/dialer-ui/data/types';
import { BookMeetingForm } from '@/features/calls/components/book-meeting.form';
import { CallSubtitles, TranscribeCallButton } from '@/features/transcription';

const CALL_ID = 'call-demo';
const CONTACT_ID = 'contact-demo';

const VIEW = {
  callId: CALL_ID,
  recordingAvailable: false,
  transcriptionEnabled: true,
  realtime: {
    id: 't-demo',
    source: 'realtime',
    status: 'transcribing',
    text: null,
    language: 'es',
    confidence: null,
    errorMessage: null,
    startedAt: '2026-11-05T13:38:00.000Z',
    completedAt: null,
    durationMs: null,
    segments: [
      {
        id: 's1',
        text: '¿Qué día te viene bien para ver la demo?',
        speaker: null,
        track: 'inbound',
        confidence: 0.98,
        startMs: 128000,
        endMs: 131000,
        createdAt: '2026-11-05T13:40:11.000Z'
      }
    ]
  },
  recording: null,
  livePartial: {
    track: 'outbound',
    text: 'El jueves a las diez me viene bien.'
  }
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

if (typeof window !== 'undefined' && !(window as any).__zzLanding) {
  (window as any).__zzLanding = true;

  // Thursday 5 November 2026, 09:40 in the browser's zone.
  const RealDate = Date;
  const offset = new RealDate(2026, 10, 5, 9, 40, 0).getTime() - RealDate.now();
  class FakeDate extends RealDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [any]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  (window as any).Date = FakeDate;

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!/\/api\//.test(url) || url.includes('/_next/')) {
      return realFetch(input as any, init);
    }
    const method = (init?.method ?? 'GET').toUpperCase();
    (window as any).__zzCalls = [
      ...((window as any).__zzCalls ?? []),
      `${method} ${url.replace(/^.*\/api/, '')}`
    ];
    if (url.includes(`/transcription/calls/${CALL_ID}`)) return json(VIEW);
    if (url.includes('/call-recording-settings'))
      return json({
        recordAllCalls: false,
        transcribeRealtime: true,
        transcribeRecordings: false
      });
    if (url.includes(`/contacts/${CONTACT_ID}`))
      return json({
        id: CONTACT_ID,
        firstName: 'Ana',
        lastName: 'Ríos',
        email: 'ana@estudionorte.com'
      });
    if (url.includes('/calendar/calendars'))
      return json([
        {
          id: 'cal-ventas',
          name: 'Ventas · Google Calendar',
          timezone: 'America/New_York',
          isDefault: true,
          archivedAt: null,
          integration: {
            id: 'int-google',
            provider: 'google',
            email: 'ventas@northwind.example'
          }
        }
      ]);
    if (url.includes('/calendar/availability'))
      return json([
        { time: '09:00', available: false, eventName: 'Ocupado' },
        { time: '09:30', available: false, eventName: 'Ocupado' },
        { time: '10:00', available: true },
        { time: '10:30', available: true },
        { time: '11:00', available: false, eventName: 'Ocupado' },
        { time: '11:30', available: true },
        { time: '12:00', available: true }
      ]);
    if (/\/meetings(\?|$)/.test(url) && method === 'POST')
      return json({ id: 'meeting-demo' });
    return method === 'GET' ? json([]) : json({});
  };
}

function Capture() {
  const locale = useLocale();
  const tWorkspace = useTranslations('calls.workspace');
  const tStatus = useTranslations('calls.activeCallStatus');
  const slots = useMemo<DialerSlots>(
    () => ({
      renderBookMeeting: ({
        contactId,
        callId,
        onBooked,
        onCancel,
        layout,
        disabled,
        onPendingChange
      }) => (
        <BookMeetingForm
          key={contactId}
          layout={layout}
          disabled={disabled}
          onPendingChange={onPendingChange}
          contactId={contactId}
          callId={callId}
          onBooked={onBooked}
          onCancel={onCancel}
        />
      ),
      renderSubtitles: ({ show }) => (
        <CallSubtitles data={VIEW as any} show={show} />
      ),
      renderTranscribeButton: ({ callId, mode, onView }) => (
        <TranscribeCallButton
          callId={callId}
          mode={mode === 'active' ? 'active' : 'history'}
          size='sm'
          autoTranscribeEnabled
          className='h-12 min-w-11 cursor-pointer flex-col gap-1 border-0 bg-transparent px-2 text-xs font-normal shadow-none xl:px-3'
          onView={onView}
        />
      )
    }),
    []
  );
  const noop = () => {};
  const asyncNoop = async () => {};
  return (
    <DialerProvider
      locale={locale}
      data={{
        saveCallOutcome: async () => ({}),
        listDispositions: async () => []
      }}
      recordingSettings={{ recordAllCalls: false, transcribeRealtime: true }}
      slots={slots}
      labels={{
        workspace: Object.fromEntries(
          Object.keys(DEFAULT_WORKSPACE_LABELS).map((key) => [
            key,
            tWorkspace(key)
          ])
        ) as DialerWorkspaceLabels
      }}
    >
      <ActiveCallModal
        open
        onClose={noop}
        number='+1 (305) 555-0148'
        contactName='Ana Ríos'
        statusText={tStatus('connected')}
        isConnected
        isRecording
        onHangup={noop}
        onToggleMute={asyncNoop}
        onToggleHold={asyncNoop}
        onToggleRecording={asyncNoop}
        onSendDTMF={noop}
        onPostCallClose={noop}
        contactId={CONTACT_ID}
        callId={CALL_ID}
      />
    </DialerProvider>
  );
}

export default function Page() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = 'dark';
    setMounted(true);
  }, []);
  return (
    <ClerkAppProvider>
      <div className='dark bg-background min-h-screen'>
        {mounted ? <Capture /> : null}
      </div>
    </ClerkAppProvider>
  );
}
