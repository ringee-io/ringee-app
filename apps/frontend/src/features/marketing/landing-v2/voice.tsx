'use client';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowUpRight,
  Calendar,
  Check,
  Pause,
  Play,
  RotateCcw
} from 'lucide-react';
import { cx } from './copy';
import { LandingLink } from './navigate';
import { AUDIO_EVENT, announcePlayback } from './shell';
import s from './landing.module.css';

/** `/landing-v2/agent-en.mp3`, a synthetic sample call: 16.15 s. */
const LENGTH = 16.15;
/** RMS of 84 equal windows of the recording, as a share of the loudest. */
const BARS = [
  6, 48, 52, 29, 59, 9, 6, 6, 54, 46, 86, 43, 40, 49, 35, 20, 38, 49, 35, 35,
  27, 6, 6, 53, 33, 95, 47, 44, 33, 64, 41, 33, 30, 52, 10, 6, 6, 6, 69, 51, 67,
  46, 35, 62, 66, 24, 24, 6, 6, 6, 6, 80, 38, 43, 100, 51, 40, 29, 6, 6, 6, 57,
  67, 67, 26, 57, 14, 6, 6, 57, 73, 69, 35, 63, 21, 36, 51, 36, 26, 50, 12, 6,
  6, 6
];
/** Who speaks when, measured on the recording. */
const ANA = { from: 9.8, to: 11.75 };
const TURNS = [
  { key: 'greeting', ana: false, from: 0, to: 7.3, stamp: '0:00' },
  { key: 'offer', ana: false, from: 7.3, to: ANA.from, stamp: '0:07' },
  { key: 'agree', ana: true, from: ANA.from, to: ANA.to, stamp: '0:09' },
  { key: 'confirm', ana: false, from: ANA.to, to: LENGTH, stamp: '0:11' }
] as const;
/** The calendar check, then the agreed time underlined as it is said. */
const TOOL_AT = 6.8;
const STROKES = { offer: 7.8, agree: 10.2, result: 14.6 };

function clock(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

/** The agent's voice: a sample call, its waveform and its transcript. */
export function VoiceSample() {
  const t = useTranslations('voice');
  const area = useRef<HTMLElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [live, setLive] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let shown = -1;
    const tick = () => {
      const now = Math.min(LENGTH, audio.current?.currentTime ?? 0);
      if (Math.abs(now - shown) >= 0.05) {
        shown = now;
        setTime(now);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Pauses off screen, in a hidden tab, or when the demo starts.
  useEffect(() => {
    const player = audio.current;
    const node = area.current;
    if (!player || !node) return;
    const pause = () => player.pause();
    const observer =
      'IntersectionObserver' in window
        ? new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) pause();
          })
        : null;
    observer?.observe(node);
    const hidden = () => {
      if (document.hidden) pause();
    };
    const other = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== 'voice') pause();
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener(AUDIO_EVENT, other);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener(AUDIO_EVENT, other);
      pause();
    };
  }, []);

  function toggle() {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    if (failed) {
      setFailed(false);
      player.load();
    }
    if (ended) {
      player.currentTime = 0;
      setTime(0);
      setEnded(false);
    }
    setLive(true);
    void player.play().catch((error: DOMException) => {
      if (error.name !== 'AbortError') setFailed(true);
    });
  }

  const lit = Math.round((time / LENGTH) * BARS.length);
  const label = failed
    ? t('error')
    : playing
      ? t('pause')
      : ended
        ? t('again')
        : time > 0
          ? t('resume')
          : t('listen');
  const Icon = failed || ended ? RotateCcw : playing ? Pause : Play;
  const stroke = (at: number) =>
    function Stroke(chunks: ReactNode) {
      return <span className={cx(s.stk, time >= at && s.on)}>{chunks}</span>;
    };
  // Nothing is highlighted until the sample has started.
  const speaking = (from: number, to: number) =>
    (live || time > 0) && time >= from && time < to;

  return (
    <section
      ref={area}
      id='ai-voice-agents'
      className={cx(s.vz, live && s.live)}
    >
      <div className={s.w}>
        <div className={s.vzL}>
          <p className={s.eyb} data-rv=''>
            {t('eyebrow')}
          </p>
          <h2 className={s.h2} data-rv=''>
            {t('title')}
          </h2>
          <p className={s.vzI} data-rv=''>
            {t('text')}
          </p>
          <div className={s.vp} data-rv=''>
            <div className={s.vpT}>
              <button type='button' className={s.vb} onClick={toggle}>
                <Icon
                  className={cx(s.ic, Icon !== RotateCcw && s.f)}
                  aria-hidden
                />
                <span>{label}</span>
              </button>
              <span className={s.vt}>
                {clock(time)} / {clock(LENGTH)}
              </span>
            </div>
            <div className={s.wv} aria-hidden data-rv=''>
              {BARS.map((bar, index) => {
                const start = (index / BARS.length) * LENGTH;
                return (
                  <i
                    key={index}
                    className={cx(
                      index < lit && s.on,
                      start >= ANA.from && start < ANA.to && s.ana
                    )}
                    style={
                      {
                        height: `${Math.round(6 + bar * 0.6)}px`,
                        '--i': index
                      } as CSSProperties
                    }
                  />
                );
              })}
            </div>
            <div
              className={s.wt}
              style={{
                gridTemplateColumns: `${ANA.from}fr ${ANA.to - ANA.from}fr ${LENGTH - ANA.to}fr`
              }}
            >
              <span className={cx(speaking(0, ANA.from) && s.on)}>
                {t('agent')}
              </span>
              <span className={cx(s.a2, speaking(ANA.from, ANA.to) && s.on)}>
                {t('ana')}
              </span>
              <span className={cx(speaking(ANA.to, LENGTH) && s.on)}>
                {t('agentShort')}
              </span>
            </div>
            <audio
              ref={audio}
              preload='none'
              src='/landing-v2/agent-en.mp3'
              onPlay={() => {
                announcePlayback('voice');
                setPlaying(true);
              }}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setTime(LENGTH);
                setPlaying(false);
                setLive(false);
                setEnded(true);
              }}
              onError={() => {
                setPlaying(false);
                setFailed(true);
              }}
            />
          </div>
          <p className={s.vm} data-rv=''>
            {t('plan')}
          </p>
          <LandingLink className={s.lk} href='/ai-voice-agents' data-rv=''>
            <span>{t('setup')}</span>
            <ArrowUpRight className={s.ic} aria-hidden />
          </LandingLink>
        </div>
        <div className={s.vzR} data-rv='160'>
          <div className={s.tx} aria-label={t('transcriptLabel')} role='group'>
            <div className={s.txH}>
              <span>{t('transcript')}</span>
              <span>{t('outbound')}</span>
            </div>
            {TURNS.map((turn) => (
              <div key={turn.key}>
                <div
                  className={cx(
                    s.tr,
                    turn.ana && s.ana,
                    speaking(turn.from, turn.to) && s.on,
                    time >= turn.to && s.done
                  )}
                >
                  <div className={s.trN}>
                    {turn.ana ? t('ana') : t('agent')} <time>{turn.stamp}</time>
                  </div>
                  <p>
                    {turn.key === 'offer'
                      ? t.rich('offer', { stk: stroke(STROKES.offer) })
                      : turn.key === 'agree'
                        ? t.rich('agree', { stk: stroke(STROKES.agree) })
                        : t(turn.key)}
                  </p>
                </div>
                {turn.key === 'greeting' && (
                  <p className={cx(s.tool, time >= TOOL_AT && s.on)}>
                    <Calendar className={s.ic} aria-hidden />
                    {t('tool')}
                  </p>
                )}
              </div>
            ))}
            <div className={s.txR}>
              <span className={s.oki}>
                <Check className={s.ic} aria-hidden />
              </span>
              <div>
                <strong>
                  {t.rich('result', { stk: stroke(STROKES.result) })}
                </strong>
                <small>{t('resultNote')}</small>
              </div>
            </div>
            <p className={s.txN}>{t('cost')}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
