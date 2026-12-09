'use client';

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  Pause,
  Play,
  User,
  X
} from 'lucide-react';
import { RINGEE_LOGO_GLYPHS } from '@/features/marketing/components/ringee-logo';
import {
  SharedCallUnavailableError,
  fetchSharedCall,
  recordSharedCallView,
  reportSharedCall,
  sharedCallAudioUrl,
  sharedCallDownloadUrl
} from '../api';
import {
  clock,
  initialsOf,
  lineAt,
  waveBars,
  wavePaths
} from '../lib/shared-call';
import {
  useSharedCallFormat,
  type OutcomeTone
} from '../lib/use-shared-call-format';
import type {
  SharedCallView,
  SharedSpeaker,
  SharedTranscriptLine
} from '../types';
import styles from './shared-call-page.module.css';

const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ');

const TONE_CLASS: Record<OutcomeTone, string | undefined> = {
  success: undefined,
  info: styles.toneInfo,
  warning: styles.toneWarning,
  danger: styles.toneDanger,
  neutral: styles.toneNeutral
};

const SPEEDS = [1, 1.5, 2] as const;

/** The mark and "Ringee" from the logo — the ".io" left out. */
function RingeeWordmark() {
  return (
    <svg viewBox='0 0 1620 501' fill='currentColor' aria-hidden>
      {RINGEE_LOGO_GLYPHS.slice(0, 7).map((d, i) => (
        <path key={i} d={d} fillRule='evenodd' />
      ))}
    </svg>
  );
}

type Load =
  | { phase: 'loading' }
  | { phase: 'gone' }
  | { phase: 'error' }
  | { phase: 'ready'; view: SharedCallView };

/**
 * What `ringee.io/c/<token>` shows (CALL-017): the call its sharer chose to
 * show, read fresh from the API on every open. A revoked, expired or unknown
 * link reads the same: no longer available.
 */
export function SharedCallPage({ token }: { token: string }) {
  const t = useTranslations('activities.sharedCall');
  const [load, setLoad] = useState<Load>({ phase: 'loading' });
  const counted = useRef(false);

  const fetchView = useCallback(async () => {
    setLoad({ phase: 'loading' });
    try {
      const view = await fetchSharedCall(token);
      setLoad({ phase: 'ready', view });
      if (!counted.current) {
        counted.current = true;
        recordSharedCallView(token);
      }
    } catch (error) {
      setLoad({
        phase: error instanceof SharedCallUnavailableError ? 'gone' : 'error'
      });
    }
  }, [token]);

  useEffect(() => {
    void fetchView();
  }, [fetchView]);

  if (load.phase === 'ready') {
    return <SharedCall token={token} view={load.view} />;
  }

  return (
    <div className={styles.page}>
      {load.phase === 'loading' ? (
        <div className={styles.loading} role='status'>
          <span className={styles.spinner} aria-hidden />
          <span className={styles.srOnly}>{t('loading')}</span>
        </div>
      ) : (
        <section className={styles.gone} aria-labelledby='shared-call-gone'>
          <span className={styles.goneIcon}>
            <Lock aria-hidden />
          </span>
          <h1 id='shared-call-gone'>
            {load.phase === 'gone' ? t('goneTitle') : t('errorTitle')}
          </h1>
          <p>{load.phase === 'gone' ? t('goneText') : t('errorText')}</p>
          {load.phase === 'error' ? (
            <button
              type='button'
              className={styles.retry}
              onClick={() => void fetchView()}
            >
              {t('retry')}
            </button>
          ) : null}
        </section>
      )}
      <Footer />
    </div>
  );
}

function Footer({
  transcriptLink,
  report
}: {
  transcriptLink?: { open: boolean; toggle: () => void } | null;
  report?: () => void;
}) {
  const t = useTranslations('activities.sharedCall');
  return (
    <footer className={styles.foot}>
      <div className={styles.brand}>
        <a href='/' className={styles.brandLogo} aria-label='Ringee'>
          <RingeeWordmark />
        </a>
        <p>{t('footer')}</p>
      </div>
      {transcriptLink || report ? (
        <div className={styles.links}>
          {transcriptLink ? (
            <button
              type='button'
              onClick={transcriptLink.toggle}
              aria-pressed={transcriptLink.open}
            >
              {transcriptLink.open ? t('hideTranscript') : t('showTranscript')}
            </button>
          ) : null}
          {report ? (
            <button type='button' onClick={report}>
              {t('report')}
            </button>
          ) : null}
        </div>
      ) : null}
    </footer>
  );
}

function SharedCall({ token, view }: { token: string; view: SharedCallView }) {
  const t = useTranslations('activities.sharedCall');
  const fmt = useSharedCallFormat();

  const hasRecording = !!view.recording;
  const transcript = view.transcript;
  const lines = useMemo(() => transcript?.lines ?? [], [transcript]);
  const timed = !!transcript?.timed;

  // ── Names ────────────────────────────────────────────────────────────
  const contactName = view.contact?.name ?? null;
  const company = view.contact?.company ?? null;
  const title = contactName
    ? t('callWith', { name: contactName })
    : hasRecording
      ? t('callRecording')
      : t('callTranscript');
  const day = fmt.day(view.call.at);
  const agentLabel =
    view.agent?.name ?? view.workspaceName ?? t('agentFallback');
  const who = useCallback(
    (speaker: SharedSpeaker) =>
      speaker === 'agent'
        ? agentLabel
        : speaker === 'contact'
          ? (contactName ?? t('contactFallback'))
          : t('speakerFallback'),
    [agentLabel, contactName, t]
  );
  const agentInitials =
    initialsOf(view.agent?.name) || initialsOf(view.workspaceName).charAt(0);
  const agentSub = view.agent
    ? view.agent.ai
      ? [t('aiAgent'), view.workspaceName].filter(Boolean).join(' · ')
      : view.workspaceName
    : null;

  useEffect(() => {
    document.title = `${title} · Ringee`;
  }, [title]);

  // ── Playback ─────────────────────────────────────────────────────────
  const audio = useRef<HTMLAudioElement>(null);
  const bigPlay = useRef<HTMLButtonElement>(null);
  const linesBox = useRef<HTMLOListElement>(null);
  const panelBox = useRef<HTMLElement>(null);
  const transcriptToggle = useRef<HTMLButtonElement>(null);
  /** The control that opened the transcript: closing it gives the focus back. */
  const panelOpener = useRef<HTMLElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(
    view.recording?.durationSeconds ?? view.call.durationSeconds ?? 0
  );
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [focus, setFocus] = useState(false);
  const [panel, setPanel] = useState(!hasRecording);
  /** Whether the viewer asked to play: a load failure before that is silent. */
  const wantsPlay = useRef(false);

  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    let frame = 0;
    let shown = -1;
    // About twenty updates a second: smooth enough for the playhead, and a
    // page re-rendered on every frame would be work for nothing.
    const tick = () => {
      if (Math.abs(el.currentTime - shown) >= 0.05) {
        shown = el.currentTime;
        setTime(shown);
      }
      frame = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      cancelAnimationFrame(frame);
      setTime(el.currentTime);
    };
    const onDuration = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    };
    const onSeeked = () => setTime(el.currentTime);
    const onError = () => {
      setPlaying(false);
      if (wantsPlay.current) toast.error(t('audioError'));
    };
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('loadedmetadata', onDuration);
    el.addEventListener('durationchange', onDuration);
    el.addEventListener('seeked', onSeeked);
    el.addEventListener('error', onError);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('loadedmetadata', onDuration);
      el.removeEventListener('durationchange', onDuration);
      el.removeEventListener('seeked', onSeeked);
      el.removeEventListener('error', onError);
    };
  }, [t]);

  const play = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    // Play after the end starts over; a line picked near the end plays there.
    if (el.ended) el.currentTime = 0;
    wantsPlay.current = true;
    setFocus(true);
    if (el.error) {
      // It failed to load before anyone pressed play: say so now, and try
      // again — the failure may have been the network.
      toast.error(t('audioError'));
      el.load();
      return;
    }
    el.play().catch(() => {
      // Refused (the audio failed, or no user gesture): the error listener
      // already says so for a failure.
    });
  }, [t]);

  const pause = useCallback(() => audio.current?.pause(), []);

  const seek = useCallback(
    (seconds: number) => {
      const el = audio.current;
      if (!el) return;
      // Before the length is known the browser keeps the position and
      // applies it, clamped, once the metadata is in.
      const next =
        duration > 0
          ? Math.max(0, Math.min(duration, seconds))
          : Math.max(0, seconds);
      el.currentTime = next;
      setTime(next);
    },
    [duration]
  );

  // What the listeners below read without being registered again.
  const panelOpen = useRef(panel);
  const focused = useRef(focus);
  useEffect(() => {
    panelOpen.current = panel;
    focused.current = focus;
  }, [focus, panel]);

  // The end of the call goes back to the title and the outcome.
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    const onEnded = () => {
      setPlaying(false);
      if (!panelOpen.current) setFocus(false);
    };
    el.addEventListener('ended', onEnded);
    return () => el.removeEventListener('ended', onEnded);
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  /** A transcript line: its moment in the recording, playing. */
  const jumpTo = useCallback(
    (at: number) => {
      seek(at);
      if (audio.current?.paused) play();
    },
    [play, seek]
  );

  const openPanel = useCallback(() => {
    const active = document.activeElement;
    panelOpener.current = active instanceof HTMLElement ? active : null;
    setPanel(true);
    if (hasRecording) setFocus(true);
  }, [hasRecording]);

  /**
   * Closes the transcript. Focus inside it goes back to the control that
   * opened it — or, when that one is no longer on screen, to the player's
   * transcript button; focus elsewhere stays where it is.
   */
  const closePanel = useCallback(() => {
    const inside = !!panelBox.current?.contains(document.activeElement);
    setPanel(false);
    if (!inside) return;
    const opener = panelOpener.current;
    const target =
      opener?.isConnected && opener.getClientRects().length > 0
        ? opener
        : transcriptToggle.current;
    requestAnimationFrame(() => target?.focus({ preventScroll: true }));
  }, []);

  const togglePanel = useCallback(
    () => (panelOpen.current ? closePanel() : openPanel()),
    [closePanel, openPanel]
  );

  /** Back to the overview: pause where it was, close the transcript. */
  const overview = useCallback(
    (fromKeyboard: boolean) => {
      pause();
      setPanel(false);
      setFocus(false);
      if (fromKeyboard) {
        setTimeout(() => bigPlay.current?.focus({ preventScroll: true }), 80);
      }
    },
    [pause]
  );

  // ── What is being said ───────────────────────────────────────────────
  const current = timed ? lineAt(lines, time) : -1;
  const currentLine = current >= 0 ? lines[current]! : null;
  const previousLine = current > 0 ? lines[current - 1]! : null;
  const speaking = currentLine?.speaker ?? null;

  // The transcript follows the voice while it is open.
  useEffect(() => {
    if (!panel || current < 0) return;
    const box = linesBox.current;
    const item = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    if (!box || !item) return;
    box.scrollTo({
      top: Math.max(0, item.offsetTop - box.clientHeight / 3),
      behavior: 'smooth'
    });
  }, [current, panel]);

  // ── Keyboard: space, arrows, Escape ──────────────────────────────────
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]')) return;
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (panelOpen.current && hasRecording) {
          closePanel();
          return;
        }
        if (focused.current) overview(true);
        return;
      }
      const el = audio.current;
      if (!hasRecording || !el) return;
      if (event.key === ' ' && !target?.closest('button, a')) {
        event.preventDefault();
        if (el.paused) play();
        else pause();
      } else if (event.key === 'ArrowRight' && !target?.closest('ol')) {
        seek(el.currentTime + 5);
      } else if (event.key === 'ArrowLeft' && !target?.closest('ol')) {
        seek(el.currentTime - 5);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closePanel, hasRecording, overview, pause, play, seek]);

  // ── Waveform ─────────────────────────────────────────────────────────
  const paths = useMemo(
    () => wavePaths(waveBars(lines, duration, timed)),
    [duration, lines, timed]
  );
  const progress = duration > 0 ? Math.min(100, (time / duration) * 100) : 0;

  const onWaveClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    seek(((event.clientX - rect.left) / rect.width) * duration);
  };
  const onWaveKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Home') {
      event.preventDefault();
      seek(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      seek(duration);
    }
  };

  const report = useCallback(async () => {
    try {
      await reportSharedCall(token);
      toast.success(t('reported'), { description: t('reportedText') });
    } catch {
      toast.error(t('reportFailed'));
    }
  }, [t, token]);

  const outcome = view.outcome;
  const language = fmt.language(transcript?.language ?? null);
  const transcriptMeta = transcript
    ? [t('transcriptLines', { count: lines.length }), language]
        .filter(Boolean)
        .join(' · ')
    : '';
  const timeText = `${clock(time)} / ${clock(duration)}`;

  return (
    <div
      className={cx(
        styles.page,
        focus && hasRecording && styles.isFocus,
        panel && styles.hasPanel,
        !hasRecording && styles.noRecording
      )}
      style={{ '--progress': `${progress.toFixed(2)}%` } as CSSProperties}
    >
      {hasRecording ? (
        <button
          type='button'
          className={styles.back}
          onClick={(event) => overview(event.detail === 0)}
          tabIndex={focus ? 0 : -1}
          aria-hidden={!focus}
        >
          <span className={styles.backIcon}>
            <ArrowLeft aria-hidden />
          </span>
          <span className={styles.backText}>
            <span className={styles.srOnly}>{`${t('backPrefix')} `}</span>
            <strong>{title}</strong>
            <span className={styles.backDate}>{day}</span>
          </span>
        </button>
      ) : null}

      <main className={styles.main}>
        <section className={styles.info} aria-labelledby='shared-call-title'>
          {view.agent || view.workspaceName ? (
            <div className={styles.by}>
              <span className={styles.initials} aria-hidden>
                {agentInitials || <User />}
              </span>
              <div>
                <strong>{view.agent?.name ?? view.workspaceName}</strong>
                {view.agent && agentSub ? <span>{agentSub}</span> : null}
              </div>
            </div>
          ) : null}
          <h1 className={styles.title} id='shared-call-title'>
            {title}
          </h1>
          <p className={styles.date}>{day}</p>
          <div className={styles.meta}>
            {company ? (
              <>
                <span>{company}</span>
                <span aria-hidden>·</span>
              </>
            ) : null}
            <span>
              {view.call.direction === 'inbound'
                ? t('inboundCall')
                : t('outboundCall')}
            </span>
            <span aria-hidden>·</span>
            <span>{clock(view.call.durationSeconds ?? duration)}</span>
          </div>
          {outcome ? (
            <div
              className={cx(
                styles.result,
                TONE_CLASS[fmt.outcomeTone(outcome.code)]
              )}
            >
              <span className={styles.resultLabel}>{t('outcome')}</span>
              <p className={styles.resultValue}>
                <CheckCircle2 aria-hidden />
                {fmt.outcomeLabel(outcome)}
              </p>
              {outcome.nextStep ? (
                <p className={styles.resultNext}>
                  <Calendar aria-hidden />
                  {fmt.nextStep(outcome.nextStep)}
                </p>
              ) : null}
            </div>
          ) : null}
          {view.phones ? (
            <p className={styles.phones}>
              {[
                view.phones.from
                  ? t('from', { number: fmt.phone(view.phones.from) })
                  : null,
                view.phones.to
                  ? t('to', { number: fmt.phone(view.phones.to) })
                  : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
          {view.notes ? (
            <div className={styles.note}>
              <b>{t('notes')}</b>
              {view.notes}
            </div>
          ) : null}
          {hasRecording ? (
            <button
              ref={bigPlay}
              type='button'
              className={cx(styles.play, playing && styles.isOn)}
              onClick={() => (playing ? pause() : play())}
              aria-label={playing ? t('pause') : t('play')}
            >
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </button>
          ) : null}
        </section>

        {hasRecording ? (
          <section
            className={styles.stage}
            aria-label={t('stageLabel')}
            onClick={(event) => {
              if (focus) return;
              // Controls do their own thing — the waveform seeks, it does not
              // start playback.
              const target = event.target as HTMLElement;
              if (target.closest('button, a, [role="slider"]')) return;
              play();
            }}
          >
            <svg
              className={styles.rings}
              viewBox='0 0 728 560'
              preserveAspectRatio='xMidYMid slice'
              aria-hidden
            >
              <g fill='none' stroke='rgba(255,255,255,.055)'>
                {[170, 280, 390, 500, 610, 720].map((r) => (
                  <circle key={r} cx='70' cy='620' r={r} />
                ))}
              </g>
            </svg>
            <div className={styles.card}>
              <div className={styles.people}>
                <div
                  className={cx(
                    styles.person,
                    speaking === 'agent' && styles.speakingAgent
                  )}
                >
                  <span className={styles.initials} aria-hidden>
                    {agentInitials || <User />}
                  </span>
                  <div>
                    <strong>{agentLabel}</strong>
                    {view.agent && view.workspaceName ? (
                      <span>{view.workspaceName}</span>
                    ) : null}
                  </div>
                </div>
                <span className={styles.linkLine} aria-hidden />
                <div
                  className={cx(
                    styles.person,
                    styles.personContact,
                    speaking === 'contact' && styles.speakingContact
                  )}
                >
                  <span className={styles.initials} aria-hidden>
                    {initialsOf(contactName) || <User />}
                  </span>
                  <div>
                    <strong>{contactName ?? t('contactFallback')}</strong>
                    {company ? <span>{company}</span> : null}
                  </div>
                </div>
              </div>

              {timed && currentLine ? (
                <div className={styles.caption} aria-live='off'>
                  {previousLine ? (
                    <p className={styles.prev}>
                      {`${who(previousLine.speaker)}: ${previousLine.text}`}
                    </p>
                  ) : null}
                  <span
                    className={cx(
                      styles.who,
                      currentLine.speaker === 'agent' && styles.whoAgent
                    )}
                  >
                    {`${who(currentLine.speaker)} · ${clock(currentLine.at)}`}
                  </span>
                  <p className={styles.now}>{currentLine.text}</p>
                </div>
              ) : timed && lines.length > 0 ? (
                <div className={styles.caption} aria-live='off'>
                  <span
                    className={cx(
                      styles.who,
                      lines[0]!.speaker === 'agent' && styles.whoAgent
                    )}
                  >
                    {`${who(lines[0]!.speaker)} · ${clock(lines[0]!.at)}`}
                  </span>
                  <p className={styles.now}>{lines[0]!.text}</p>
                </div>
              ) : null}

              <div
                className={styles.wave}
                role='slider'
                tabIndex={0}
                aria-label={t('position')}
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(time)}
                aria-valuetext={t('positionValue', {
                  now: clock(time),
                  total: clock(duration)
                })}
                onClick={onWaveClick}
                onKeyDown={onWaveKey}
              >
                {(['waveBase', 'waveDone'] as const).map((layer) => (
                  <svg
                    key={layer}
                    className={styles[layer]}
                    viewBox='0 0 600 56'
                    preserveAspectRatio='none'
                    aria-hidden
                  >
                    <path className={styles.waveAgent} d={paths.agent} />
                    <path className={styles.waveContact} d={paths.contact} />
                    <path className={styles.waveUnknown} d={paths.unknown} />
                  </svg>
                ))}
                <span className={styles.head} />
              </div>

              <div className={styles.controls}>
                <button
                  type='button'
                  className={cx(styles.toggle, !playing && styles.toggleIdle)}
                  onClick={() => (playing ? pause() : play())}
                  aria-label={playing ? t('pause') : t('play')}
                >
                  {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
                </button>
                <span className={styles.time} aria-hidden>
                  <b>{clock(time)}</b> <span>{`/ ${clock(duration)}`}</span>
                </span>
                <span className={styles.srOnly}>{timeText}</span>
                <div className={styles.controlsEnd}>
                  <button
                    type='button'
                    className={styles.ctl}
                    aria-label={t('speed')}
                    onClick={() =>
                      setSpeed(
                        (s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]!
                      )
                    }
                  >
                    {`${speed}×`}
                  </button>
                  {transcript ? (
                    <button
                      ref={transcriptToggle}
                      type='button'
                      className={styles.ctl}
                      aria-label={t('transcript')}
                      aria-pressed={panel}
                      onClick={togglePanel}
                    >
                      <FileText aria-hidden />
                      <span className={styles.ctlLabel}>{t('transcript')}</span>
                    </button>
                  ) : null}
                  {view.recording?.downloadable ? (
                    <a
                      className={styles.ctl}
                      href={sharedCallDownloadUrl(token)}
                      aria-label={t('download')}
                      title={t('download')}
                    >
                      <Download aria-hidden />
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
            <audio
              ref={audio}
              src={sharedCallAudioUrl(token)}
              preload='metadata'
            />
          </section>
        ) : null}

        {transcript ? (
          <aside
            ref={panelBox}
            className={styles.panel}
            aria-label={t('transcript')}
            aria-hidden={hasRecording && !panel}
          >
            <header className={styles.panelHead}>
              <div>
                <h2>{t('transcript')}</h2>
                <p>{transcriptMeta}</p>
              </div>
              {hasRecording ? (
                <button
                  type='button'
                  className={styles.panelClose}
                  onClick={closePanel}
                  aria-label={t('closeTranscript')}
                  tabIndex={panel ? 0 : -1}
                >
                  <X aria-hidden />
                </button>
              ) : null}
            </header>
            <TranscriptLines
              listRef={linesBox}
              lines={lines}
              current={current}
              timed={timed}
              clickable={hasRecording && timed}
              reachable={!hasRecording || panel}
              who={who}
              onPick={jumpTo}
            />
          </aside>
        ) : null}
      </main>

      <Footer
        transcriptLink={
          transcript && hasRecording
            ? { open: panel, toggle: togglePanel }
            : null
        }
        report={() => void report()}
      />
    </div>
  );
}

/**
 * The transcript's lines. Its own memoized piece: the page re-renders as the
 * playhead moves, the list only when the line being said changes.
 */
const TranscriptLines = memo(function TranscriptLines({
  listRef,
  lines,
  current,
  timed,
  clickable,
  reachable,
  who,
  onPick
}: {
  listRef: React.Ref<HTMLOListElement>;
  lines: SharedTranscriptLine[];
  current: number;
  timed: boolean;
  clickable: boolean;
  /** Whether the list is on screen: a hidden panel keeps its lines out of Tab. */
  reachable: boolean;
  who: (speaker: SharedSpeaker) => string;
  onPick: (at: number) => void;
}) {
  return (
    <ol className={styles.lines} ref={listRef}>
      {lines.map((line, index) => {
        const body = (
          <>
            {timed ? <time>{clock(line.at)}</time> : null}
            <b
              className={
                line.speaker === 'agent' ? styles.lineAgent : undefined
              }
            >
              {who(line.speaker)}
            </b>
            <span className={styles.lineText}>{line.text}</span>
          </>
        );
        const now = index === current;
        return (
          <li key={index} data-line={index}>
            {clickable ? (
              <button
                type='button'
                className={cx(styles.line, now && styles.lineNow)}
                aria-current={now ? 'true' : undefined}
                tabIndex={reachable ? 0 : -1}
                onClick={() => onPick(line.at ?? 0)}
              >
                {body}
              </button>
            ) : (
              <div className={cx(styles.line, !timed && styles.lineUntimed)}>
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
});
