'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { useDialerSession } from '../hooks/use-dialer-session';
import { useDialerEvents } from '../hooks/use-dialer-events';
import { useDialerCallEngine } from '../hooks/use-dialer-call';
import type { CarrierRoute } from '@ringee/dialer-core/engine';
import {
  isLiveCallState,
  useDialerCallStore
} from '../store/dialer-call.store';
import { useTelnyxStore } from '@/features/calls/store/telnyx.store';
import { useDialerAttemptStore } from '../store/dialer-attempt.store';
import { useDialerLeadStore } from '../store/dialer-lead.store';
import { useCallIdBySession } from '@/features/transcription';
import { DialerStatusBar } from './dialer-status-bar';
import { LeadPanel } from './lead-panel';
import { SoftphonePanel } from './softphone-panel';
import { ScriptPanel } from './script-panel';
import { DispositionPanel } from './disposition-panel';
import { PanelHeader } from './panel-header';
import { SessionStartCard } from './session-start-card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@ringee/frontend-shared/components/ui/alert-dialog';
import { cn } from '@ringee/frontend-shared/lib/utils';
import { Loader2, Users, CalendarDays } from 'lucide-react';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup
} from '@ringee/frontend-shared/components/ui/resizable';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { DialerMode } from '@/features/campaigns/types/campaign.types';

interface Props {
  campaignId: string;
  /** Shown in the header; the page route does not know it. */
  campaignName?: string;
  campaignMode?: DialerMode;
  /**
   * Leave the workspace. The campaign page passes this to close its modal; the
   * standalone route falls back to navigating to the campaign.
   */
  onExit?: () => void;
  /**
   * Opened by a "Start calling" pressed outside the workspace (the Call page):
   * that press was the start, so the session starts as soon as the line is
   * ready instead of asking again. Only once — a session ended later goes back
   * to the start screen.
   */
  autoStart?: boolean;
  className?: string;
}

export function AgentWorkspace({
  campaignId,
  campaignName,
  campaignMode,
  onExit,
  autoStart = false,
  className = 'h-[calc(100dvh-52px)]'
}: Props) {
  const router = useRouter();
  const t = useTranslations('dialer.workspace');
  const tCallStatus = useTranslations('calls.activeCallStatus');
  const tWorkspace = useTranslations('calls.workspace');
  const {
    sessionId,
    status,
    startSession,
    endSession,
    pauseSession,
    resumeSession
  } = useDialerSession(campaignId);

  // The one place the campaign call is placed and followed.
  const { dial } = useDialerCallEngine();
  // A session started before the phone line registers would be handed a lead
  // it cannot dial, and pause on the spot.
  const lineReady = useTelnyxStore((s) => s.status === 'registered');
  const callLive = useDialerCallStore((s) => isLiveCallState(s.state));
  const currentLead = useDialerLeadStore((s) => s.currentLead);
  // The Ringee call behind the leg, which its transcript is keyed by. Resolved
  // once, here, for the call bar during the call and the script column after.
  const telnyxSessionId = useDialerCallStore(
    (s) => (s.call as any)?.telnyxIDs?.telnyxSessionId as string | undefined
  );
  const attemptId = useDialerAttemptStore((s) => s.attemptId);
  const trackedAttemptId = useDialerCallStore((s) => s.attemptId);
  const callSessionRef = useRef<{
    attemptId: string;
    sessionId: string;
  } | null>(null);
  if (telnyxSessionId && attemptId && trackedAttemptId === attemptId) {
    callSessionRef.current = { attemptId, sessionId: telnyxSessionId };
  }
  // Keep the lookup alive after hang-up, including a Call row created late by
  // the webhook. A new attempt must never use the previous call's id.
  const workspaceCallId = useCallIdBySession(
    callSessionRef.current?.attemptId === attemptId
      ? callSessionRef.current.sessionId
      : null
  );
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [ending, setEnding] = useState(false);
  const [exitAction, setExitAction] = useState<'leave' | 'end'>('leave');
  const draftBlockedRef = useRef(false);
  // Until the automatic start has run its course, the start screen — whose
  // question was already answered — is not shown.
  const [autoStarting, setAutoStarting] = useState(autoStart);
  const autoStartedRef = useRef(false);

  const handleStart = useCallback(async () => {
    setStarting(true);
    setStartError(null);
    try {
      await startSession();
    } catch (err: any) {
      const message =
        err?.status === 403
          ? t('notAssigned')
          : err?.message || t('startFailed');
      setStartError(message);
      toast.error(message);
    } finally {
      setStarting(false);
    }
  }, [startSession, t]);

  useEffect(() => {
    if (!autoStart || autoStartedRef.current || !lineReady) return;
    autoStartedRef.current = true;
    void handleStart().finally(() => setAutoStarting(false));
  }, [autoStart, lineReady, handleStart]);

  const leave = useCallback(() => {
    if (onExit) onExit();
    else router.push(`/dashboard/campaigns/${campaignId}`);
  }, [campaignId, onExit, router]);

  // Leaving is never allowed over a live call: the call would lose its screen
  // and its hang-up button. With a session running it is confirmed first,
  // because leaving ends the session and hands its lead back to the queue.
  function requestExit() {
    if (callLive || draftBlockedRef.current) return;
    setExitAction('leave');
    if (sessionId) setConfirmExit(true);
    else leave();
  }

  function requestEnd() {
    if (callLive || draftBlockedRef.current) return;
    setExitAction('end');
    setConfirmExit(true);
  }

  async function endAndLeave() {
    if (callLive || draftBlockedRef.current) return;
    setEnding(true);
    try {
      if ((await endSession()) && exitAction === 'leave') leave();
    } finally {
      setEnding(false);
      setConfirmExit(false);
    }
  }

  // A reload or a closed tab drops the WebRTC leg with the page. Ask first.
  useEffect(() => {
    if (!callLive) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [callLive]);

  // When backend sends call.initiate via SSE, place the actual WebRTC call.
  // Forward the attemptId so it can be linked to the call's webhooks.
  const handleCallInitiate = useCallback(
    (data: {
      attemptId: string;
      phoneNumber: string;
      callerIdNumber: string | null;
      carrierRoute?: CarrierRoute;
      dialToken?: string;
    }) => {
      dial(
        data.phoneNumber,
        data.callerIdNumber,
        data.attemptId,
        data.carrierRoute,
        data.dialToken
      );
    },
    [dial]
  );

  // Connect SSE for real-time events, with call initiate callback
  useDialerEvents(sessionId, handleCallInitiate);

  const exitDialog = (
    <AlertDialog
      open={confirmExit}
      onOpenChange={(open) => !open && !ending && setConfirmExit(false)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('exitDialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('exitDialog.description')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={ending}>
            {t('exitDialog.stay')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={ending}
            onClick={(event) => {
              event.preventDefault();
              void endAndLeave();
            }}
          >
            {ending ? <Loader2 className='h-4 w-4 animate-spin' /> : null}
            {t('exitDialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const sessionControls = (
    submit?: ReactNode,
    blocked = false,
    pending = false
  ) => (
    <DialerStatusBar
      campaignName={campaignName}
      status={status}
      onBack={requestExit}
      onPause={pauseSession}
      onResume={resumeSession}
      onEnd={requestEnd}
      sessionActive={!!sessionId}
      blocked={blocked || starting || ending}
      pending={pending}
      campaignMode={campaignMode}
    >
      {submit}
    </DialerStatusBar>
  );

  const body = !sessionId ? (
    <div
      className={cn(
        'bg-background relative flex min-h-0 flex-col gap-3 overflow-hidden p-3 sm:p-4 lg:px-5',
        className
      )}
    >
      <div className='flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-2 sm:p-6'>
        {autoStarting ? (
          <p
            role='status'
            className='text-muted-foreground flex items-center gap-2 text-sm'
          >
            <Loader2 className='size-4 animate-spin motion-reduce:animate-none' />
            {lineReady ? t('starting') : tCallStatus('connecting')}
          </p>
        ) : (
          <SessionStartCard
            onStart={() => void handleStart()}
            starting={starting}
            lineReady={lineReady}
            error={startError}
            campaignName={campaignName}
            dialerMode={campaignMode}
          />
        )}
      </div>
      <div className='shrink-0 overflow-hidden rounded-xl border'>
        {sessionControls()}
      </div>
    </div>
  ) : (
    <DispositionPanel callId={workspaceCallId}>
      {({
        outcomes,
        notes,
        scheduling,
        submit,
        busy,
        hasPendingOutcome,
        contactRefreshKey
      }) => {
        draftBlockedRef.current = busy || hasPendingOutcome;
        return (
          <div
            className={cn(
              'bg-background relative flex min-h-0 flex-col gap-3 overflow-hidden p-3 sm:p-4 lg:px-5',
              className
            )}
          >
            <div
              className={cn('shrink-0', !currentLead && !callLive && 'hidden')}
            >
              <SoftphonePanel
                campaignId={campaignId}
                sessionId={sessionId}
                transcriptionCallId={workspaceCallId}
              />
            </div>
            <div className='bg-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border shadow-sm'>
              <div className='flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto'>
                {outcomes}
                {!currentLead && !callLive ? (
                  <div className='flex min-h-64 flex-1 items-center justify-center p-6'>
                    <LeadPanel />
                  </div>
                ) : (
                  <ResizablePanelGroup
                    direction='horizontal'
                    className='min-h-0 flex-1 max-lg:!h-auto max-lg:!flex-none max-lg:!flex-col max-lg:!overflow-visible'
                  >
                    <ResizablePanel
                      defaultSize={25}
                      minSize={20}
                      className='flex min-w-0 max-lg:!flex-none max-lg:!overflow-visible'
                    >
                      <section className='flex min-h-0 w-full flex-col'>
                        <PanelHeader
                          icon={Users}
                          title={tWorkspace('contact')}
                        />
                        <div className='min-h-0 flex-1 lg:overflow-y-auto'>
                          <LeadPanel refreshKey={contactRefreshKey} />
                        </div>
                      </section>
                    </ResizablePanel>
                    <ResizableHandle
                      withHandle
                      className='w-1.5 border-x bg-transparent max-lg:hidden [&_svg]:hidden [&>div]:w-1 [&>div]:border-0'
                    />
                    <ResizablePanel
                      defaultSize={42}
                      minSize={25}
                      className='flex min-w-0 max-lg:!min-h-[30rem] max-lg:!flex-none max-lg:!overflow-visible'
                    >
                      <ScriptPanel
                        notes={notes}
                        transcriptionCallId={callLive ? null : workspaceCallId}
                      />
                    </ResizablePanel>
                    <ResizableHandle
                      withHandle
                      className='w-1.5 border-x bg-transparent max-lg:hidden [&_svg]:hidden [&>div]:w-1 [&>div]:border-0'
                    />
                    <ResizablePanel
                      defaultSize={33}
                      minSize={25}
                      className='flex min-w-0 max-lg:!flex-none max-lg:!overflow-visible'
                    >
                      <section className='flex min-h-0 w-full flex-col'>
                        <PanelHeader
                          icon={CalendarDays}
                          title={tWorkspace('schedule')}
                        />
                        <div className='min-h-0 flex-1 lg:overflow-y-auto'>
                          {scheduling}
                        </div>
                      </section>
                    </ResizablePanel>
                  </ResizablePanelGroup>
                )}
              </div>
              {sessionControls(submit, busy || hasPendingOutcome, busy)}
            </div>
          </div>
        );
      }}
    </DispositionPanel>
  );

  if (!sessionId) draftBlockedRef.current = false;

  // One confirmation for both screens, so ending the session under it does
  // not unmount and replay it.
  return (
    <>
      {body}
      {exitDialog}
    </>
  );
}
