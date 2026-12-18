'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { useTranslations } from 'next-intl';
import {
  Calendar,
  Check,
  ChevronRight,
  Disc,
  FileText,
  Headphones,
  LayoutGrid,
  List,
  MessageSquare,
  Mic,
  Pause,
  Phone,
  PhoneForwarded,
  PhoneOff,
  Play,
  SquarePen,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { FULL_DEMO_VIDEO_ID } from '../site';
import { cx } from './copy';
import { AUDIO_EVENT, announcePlayback, useShell } from './shell';
import s from './landing.module.css';

/** Opens the demo dialog: the opening's play link, the caption link, a menu row. */
export function WatchDemo({
  className,
  children
}: {
  className: string;
  children: ReactNode;
}) {
  const { openDemo } = useShell();
  return (
    <button type='button' className={className} onClick={openDemo}>
      {children}
    </button>
  );
}

/**
 * The demo dialog: the YouTube walkthrough of booking a meeting, in the
 * foreground. The player mounts only while the dialog is open, so closing it
 * stops the video.
 */
export function DemoVideo() {
  const t = useTranslations('demo');
  const { demoOpen, closeDemo } = useShell();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (demoOpen && !node.open) {
      node.showModal();
      announcePlayback('video');
    } else if (!demoOpen && node.open) {
      node.close();
    }
  }, [demoOpen]);

  return (
    <dialog
      ref={dialog}
      className={s.tour}
      aria-label={t('video')}
      onClose={closeDemo}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <button
        type='button'
        className={cx(s.btn, s.sm, s.unbig)}
        onClick={() => dialog.current?.close()}
      >
        <X className={s.ic} aria-hidden />
        {t('close')}
      </button>
      {demoOpen && (
        <div className={s.film}>
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${FULL_DEMO_VIDEO_ID}?autoplay=1&rel=0&playsinline=1`}
            title={t('video')}
            allow='autoplay; encrypted-media; fullscreen; picture-in-picture'
            allowFullScreen
          />
        </div>
      )}
    </dialog>
  );
}

const TOTAL = 20;
/** Chapter starts, one per scene. */
const CHAPTERS = [0, 3.6, 9, 13, 16] as const;
const CHAPTER_KEYS = ['dial', 'open', 'pick', 'confirm', 'saved'] as const;
/** The cursor clicks "Call", the 10:00 slot and "Book". */
const CLICKS = [2.9, 12, 12.7];
/**
 * Captions, timed to `/landing-v2/call-en.mp3`: Alex speaks from 3.7 s, Ana
 * answers at 9.2 s and Alex confirms at 11.6 s; the call ends at 14.5 s.
 */
const LINES = [
  { at: 0, key: 'dial' },
  { at: 3.6, key: 'ask' },
  { at: 9.1, key: 'reply' },
  { at: 11.5, key: 'confirm' },
  { at: 16, key: 'saved' }
] as const;
const SLOTS = [
  { time: '9:00', busy: true },
  { time: '9:30' },
  { time: '10:00', pick: true },
  { time: '10:30' },
  { time: '11:00', busy: true },
  { time: '11:30' }
];
const DAYS = [
  { day: 2, off: true },
  { day: 3, today: true },
  { day: 4 },
  { day: 5, selected: true },
  { day: 6 },
  { day: 7, off: true },
  { day: 8, off: true }
];
const STAGE = { width: 1232, height: 704 };

function sceneAt(time: number) {
  return time < 3.6 ? 1 : time < 9 ? 2 : time < 13 ? 3 : time < 16 ? 4 : 5;
}

function playback(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function timer(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

/**
 * "Watch demo": the whole call workspace in the foreground, a 20-second cut
 * of a call with Ana that ends with the meeting booked and saved to her
 * activity. Local, illustrative UI only: nothing dials and nothing connects.
 */
export function DemoTour() {
  const t = useTranslations('demo');
  const { demoOpen, closeDemo } = useShell();
  const dialog = useRef<HTMLDialogElement>(null);
  const shot = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLSpanElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const clock = useRef(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [sound, setSound] = useState(false);
  const [fit, setFit] = useState(1);

  function seek(at: number) {
    clock.current = at;
    setTime(at);
  }

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (demoOpen && !node.open) {
      node.showModal();
      clock.current = 0;
      setTime(0);
      setPlaying(true);
    } else if (!demoOpen && node.open) {
      node.close();
    }
  }, [demoOpen]);

  useEffect(() => {
    if (!playing) return;
    announcePlayback('demo');
    const click = () => {
      const node = cursor.current;
      if (!node) return;
      node.classList.remove(s.clk);
      void node.offsetWidth;
      node.classList.add(s.clk);
    };
    const id = window.setInterval(() => {
      const before = clock.current;
      const now = Math.min(TOTAL, +(before + 0.1).toFixed(2));
      clock.current = now;
      if (CLICKS.some((at) => before < at && now >= at)) click();
      setTime(now);
      if (now >= TOTAL) setPlaying(false);
    }, 100);
    return () => window.clearInterval(id);
  }, [playing]);

  useEffect(() => {
    const quiet = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== 'demo') setPlaying(false);
    };
    const hidden = () => {
      if (document.hidden) setPlaying(false);
    };
    window.addEventListener(AUDIO_EVENT, quiet);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener(AUDIO_EVENT, quiet);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  // Sound is off by default; once on, the recording follows the demo's clock.
  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    if (!sound || !playing || !demoOpen) {
      player.pause();
      return;
    }
    if (Math.abs(player.currentTime - clock.current) > 0.3)
      player.currentTime = clock.current;
    void player.play().catch(() => setSound(false));
  }, [sound, playing, demoOpen]);

  useEffect(() => {
    const player = audio.current;
    if (!player || !sound || !playing) return;
    if (Math.abs(player.currentTime - time) > 0.35) player.currentTime = time;
  }, [time, sound, playing]);

  // The 1232 × 704 stage scales down to fit the window, never up.
  useEffect(() => {
    if (!demoOpen) return;
    const measure = () =>
      setFit(
        Math.min(
          1,
          (window.innerWidth - 48) / STAGE.width,
          (window.innerHeight - 140) / STAGE.height
        )
      );
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [demoOpen]);

  const scene = sceneAt(time);
  const aim =
    scene === 1
      ? time < 1.1
        ? 'rest-call'
        : 'call'
      : scene === 3
        ? time < 10.5
          ? 'rest-book'
          : time < 12.4
            ? 'slot'
            : 'book'
        : null;

  useLayoutEffect(() => {
    const node = cursor.current;
    const frame = shot.current;
    if (!node || !frame || !aim) return;
    const place = (x: number, y: number, jump: boolean) => {
      if (jump) node.classList.add(s.jump);
      node.style.setProperty('--x', `${Math.round(x)}px`);
      node.style.setProperty('--y', `${Math.round(y)}px`);
      if (jump) {
        void node.offsetWidth;
        node.classList.remove(s.jump);
      }
    };
    if (aim === 'rest-call')
      return place(frame.clientWidth * 0.62, frame.clientHeight * 0.72, true);
    if (aim === 'rest-book')
      return place(frame.clientWidth * 0.55, frame.clientHeight * 0.62, true);
    const target = frame.querySelector<HTMLElement>(`[data-aim='${aim}']`);
    if (!target) return;
    const box = frame.getBoundingClientRect();
    const spot = target.getBoundingClientRect();
    const scale = box.width / frame.offsetWidth || 1;
    place(
      (spot.left - box.left + spot.width * 0.55) / scale,
      (spot.top - box.top + spot.height * 0.6) / scale,
      false
    );
  }, [aim, fit]);

  const line = [...LINES].reverse().find((item) => time >= item.at)!;
  const caption = t.rich(`subtitles.${line.key}`, {
    b: (chunks) => <b>{chunks}</b>,
    hl: (chunks) => (
      <mark className={time >= 9.4 ? s.hl : undefined}>{chunks}</mark>
    )
  });
  const when = (chunks: ReactNode) => <span className={s.when}>{chunks}</span>;
  const status = scene === 1 ? t('calling') : t('connected');
  const elapsed =
    scene === 1 ? timer(time * 0.8) : timer(118 + (time - 3.6) * 1.78);

  return (
    <dialog
      ref={dialog}
      className={s.tour}
      aria-label={t('dialog')}
      onClose={() => {
        setPlaying(false);
        closeDemo();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <button
        type='button'
        className={cx(s.btn, s.sm, s.unbig)}
        onClick={() => dialog.current?.close()}
      >
        <X className={s.ic} aria-hidden />
        {t('close')}
      </button>
      <div className={s.stage} style={{ '--fit': fit } as CSSProperties}>
        <div
          ref={shot}
          data-scene={scene}
          className={cx(
            s.shot,
            s.prod,
            scene >= 2 && scene <= 4 && s.zoom,
            (scene === 2 || scene === 3) && s.isAv,
            time >= 12 && s.picked,
            (scene === 5 || (scene === 4 && time >= 13.4)) && s.drawn,
            ((scene === 1 && time >= 0.5) ||
              (scene === 3 && time >= 10.3 && time < 13)) &&
              s.curOn,
            !captions && s.noSubs
          )}
        >
          <div className={s.scenes} role='img' aria-label={t('label')}>
            {/* Ana's record before the call */}
            <div className={cx(s.sc, s.scA)}>
              <div className={s.ap}>
                <div className={s.apH}>
                  <span className={s.mut}>{t('contacts')}</span>
                  <ChevronRight className={s.ic} aria-hidden />
                  <b>Ana Ríos</b>
                </div>
                <div className={s.apB}>
                  <div className={s.card2}>
                    <div className={cx(s.who, s.lgw)}>
                      <span className={cx(s.av, s.lg)}>AR</span>
                      <div>
                        <strong>Ana Ríos</strong>
                        <span className={s.mut}>
                          {t('role')} · {t('company')}
                        </span>
                      </div>
                    </div>
                    <div className={s.chips}>
                      <span className={cx(s.chip, s.chipOk)}>
                        {t('interested')}
                      </span>
                      <span className={s.chip}>{t('inbound')}</span>
                      <span className={s.chip}>{t('campaign')}</span>
                    </div>
                    <div className={s.callrow}>
                      <div>
                        <span className={s.mut}>{t('phone')}</span>
                        <span className={s.mono}>+1 (305) 555-0148</span>
                        <span className={s.mut}>{t('localTime')}</span>
                      </div>
                      <span className={cx(s.gbtn, s.callBtn)} data-aim='call'>
                        <Phone className={s.ic} aria-hidden />
                        {t('call')}
                      </span>
                    </div>
                    <p className={cx(s.mut, s.from)}>{t('from')}</p>
                  </div>
                  <div className={s.card2}>
                    <h4>{t('activity')}</h4>
                    <div className={cx(s.tlr, s.hi)}>
                      <span className={s.dot}>
                        <FileText className={s.ic} aria-hidden />
                      </span>
                      <div>
                        <b>{t('requested')}</b>
                        <span className={s.mut}>{t('requestedWhen')}</span>
                        <p>{t('requestedQuote')}</p>
                      </div>
                    </div>
                    <div className={s.tlr}>
                      <span className={s.dot}>
                        <List className={s.ic} aria-hidden />
                      </span>
                      <div>
                        <b>{t('added')}</b>
                        <span className={s.mut}>{t('addedWhen')}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* The call workspace */}
            <div className={cx(s.sc, s.scB)}>
              <div className={s.rb}>
                <div className={s.rbId}>
                  <span className={s.av}>AR</span>
                  <div>
                    <b>Ana Ríos</b>
                    <span className={cx(s.mono, s.mut)}>+1 (305) 555-0148</span>
                  </div>
                </div>
                <div className={s.rbSt}>
                  <span>{status}</span>
                  <strong>{elapsed}</strong>
                </div>
                <div className={s.rbC}>
                  <span>
                    <Mic className={s.ic} aria-hidden />
                    {t('mute')}
                  </span>
                  <span>
                    <Pause className={s.ic} aria-hidden />
                    {t('hold')}
                  </span>
                  <span>
                    <LayoutGrid className={s.ic} aria-hidden />
                    {t('keypad')}
                  </span>
                  <span>
                    <PhoneForwarded className={s.ic} aria-hidden />
                    {t('transfer')}
                  </span>
                  <span className={s.rec}>
                    <Disc className={s.ic} aria-hidden />
                    {t('recording')}
                  </span>
                  <span>
                    <FileText className={s.ic} aria-hidden />
                    {t('transcript')}
                  </span>
                  <span>
                    <Headphones className={s.ic} aria-hidden />
                    {t('audio')}
                  </span>
                </div>
                <span className={s.rbEnd}>
                  <PhoneOff className={s.ic} aria-hidden />
                  {t('end')}
                </span>
              </div>
              <div className={s.rws}>
                <div className={s.rh}>
                  <b>
                    <Headphones className={s.ic} aria-hidden />
                    {t('workspace')}
                  </b>
                  <span className={s.mut}>{t('workspaceNote')}</span>
                </div>
                <div className={s.rp}>
                  <section className={cx(s.pn2, s.ct2)}>
                    <div className={s.ph}>
                      {t('contact')}
                      <span>
                        <SquarePen className={s.ic} aria-hidden />
                        {t('edit')}
                      </span>
                    </div>
                    <div className={s.pb2}>
                      <div className={s.who}>
                        <span className={cx(s.av, s.lg)}>AR</span>
                        <div>
                          <strong>Ana Ríos</strong>
                          <span className={s.mut}>{t('role')}</span>
                        </div>
                      </div>
                      <p className={cx(s.mut, s.company)}>{t('company')}</p>
                      <div className={s.chips}>
                        <span className={cx(s.chip, s.chipOk)}>
                          {t('interested')}
                        </span>
                        <span className={s.chip}>{t('inbound')}</span>
                      </div>
                      <dl className={s.dl}>
                        <div>
                          <dt>{t('activity')}</dt>
                          <dd>{t('activityValue')}</dd>
                        </div>
                        <div>
                          <dt>{t('phones')}</dt>
                          <dd className={s.mono}>+1 (305) 555-0148</dd>
                        </div>
                        <div>
                          <dt>{t('location')}</dt>
                          <dd>{t('locationValue')}</dd>
                          <dd className={s.mut}>{t('timeZone')}</dd>
                        </div>
                      </dl>
                    </div>
                  </section>
                  <section className={s.pn2}>
                    <div className={s.ph}>
                      {t('script')}
                      <span className={s.mut}>{t('saved')}</span>
                    </div>
                    <div className={s.pb2}>
                      <div className={s.scrT}>{t('scriptName')}</div>
                      <span className={s.mut}>{t('scriptNote')}</span>
                      <div className={s.st}>
                        <span className={s.stN}>01</span>
                        <h5>{t('intro')}</h5>
                        <p>
                          {t.rich('introText', {
                            m: (chunks) => <mark>{chunks}</mark>
                          })}
                        </p>
                      </div>
                      <div className={cx(s.st, s.now)}>
                        <span className={s.stN}>02</span>
                        <h5>{t('scheduling')}</h5>
                        <p>{t('schedulingText')}</p>
                      </div>
                      <div className={s.nt}>
                        <div className={s.ntH}>
                          <span>{t('notes')}</span>
                          <span className={s.mut}>{t('notesKept')}</span>
                        </div>
                        <div className={s.ntB}>{t('note')}</div>
                      </div>
                    </div>
                  </section>
                  <section className={s.pn2}>
                    <div className={s.ph}>
                      {t('book')}
                      <Calendar className={s.ic} aria-hidden />
                    </div>
                    <div className={s.pb2}>
                      <div className={s.bkAv}>
                        <div className={s.mo}>
                          <span>{t('month')}</span>
                          <span className={s.mut}>{t('calendar')}</span>
                        </div>
                        <div className={s.wk}>
                          {t('weekdays')
                            .split(' ')
                            .map((day, index) => (
                              <span key={index}>{day}</span>
                            ))}
                        </div>
                        <div className={s.dy}>
                          {DAYS.map((day) => (
                            <span
                              key={day.day}
                              className={cx(
                                day.off && s.off,
                                day.today && s.td,
                                day.selected && s.daySel
                              )}
                            >
                              {day.day}
                            </span>
                          ))}
                        </div>
                        <div className={s.sl}>
                          {SLOTS.map((slot) => (
                            <span
                              key={slot.time}
                              data-aim={slot.pick ? 'slot' : undefined}
                              className={cx(
                                slot.busy && s.bz,
                                slot.pick && s.slotPick
                              )}
                            >
                              {slot.time}
                            </span>
                          ))}
                        </div>
                        <span className={cx(s.gbtn, s.bookBtn)} data-aim='book'>
                          {time >= 12 ? t('bookAt') : t('pick')}
                        </span>
                      </div>
                      <div className={cx(s.bkOk, s.okc)}>
                        <span className={s.okI}>
                          <Check className={s.ic} aria-hidden />
                        </span>
                        <h5>{t('booked')}</h5>
                        <p>{t('invite')}</p>
                        <dl className={s.dl}>
                          <div>
                            <dt>{t('when')}</dt>
                            <dd>{t.rich('whenValue', { when })}</dd>
                            <dd className={s.mut}>{t('whenDate')}</dd>
                          </div>
                          <div>
                            <dt>{t('meeting')}</dt>
                            <dd>{t('meetingValue')}</dd>
                          </div>
                          <div>
                            <dt>{t('calendarLabel')}</dt>
                            <dd>{t('calendar')}</dd>
                          </div>
                        </dl>
                        <p className={s.okF}>{t('wrapUp')}</p>
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            </div>

            {/* Ana's activity after the call */}
            <div className={cx(s.sc, s.scC)}>
              <div className={s.ap}>
                <div className={s.apH}>
                  <span className={s.mut}>{t('contacts')}</span>
                  <ChevronRight className={s.ic} aria-hidden />
                  <span className={s.mut}>Ana Ríos</span>
                  <ChevronRight className={s.ic} aria-hidden />
                  <b>{t('activity')}</b>
                </div>
                <div className={cx(s.apB, s.one)}>
                  <div className={cx(s.who, s.lgw)}>
                    <span className={cx(s.av, s.lg)}>AR</span>
                    <div>
                      <strong>Ana Ríos</strong>
                      <span className={s.mut}>
                        {t('role')} · {t('company')}
                      </span>
                    </div>
                    <span className={cx(s.chip, s.chipOk)}>{t('booked')}</span>
                  </div>
                  <div className={cx(s.card2, s.flat)}>
                    <div className={cx(s.tlr, s.hi)}>
                      <span className={s.dot}>
                        <Phone className={s.ic} aria-hidden />
                      </span>
                      <div>
                        <b>
                          {t('outbound')} · <span className={s.mono}>4:12</span>
                        </b>
                        <span className={s.mut}>{t('outboundWhen')}</span>
                        <p>“{t('note')}”</p>
                      </div>
                      <span className={cx(s.chip, s.chipOk)}>
                        {t('connected')}
                      </span>
                    </div>
                    <div className={cx(s.tlr, s.hi)}>
                      <span className={s.dot}>
                        <Calendar className={s.ic} aria-hidden />
                      </span>
                      <div>
                        <b>{t.rich('event', { when })}</b>
                        <span className={s.mut}>{t('eventMeta')}</span>
                      </div>
                      <span className={s.chip}>{t('upcoming')}</span>
                    </div>
                    <div className={s.tlr}>
                      <span className={s.dot}>
                        <FileText className={s.ic} aria-hidden />
                      </span>
                      <div>
                        <b>{t('requested')}</b>
                        <span className={s.mut}>{t('requestedWhen')}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <span ref={cursor} className={s.cur} aria-hidden>
            <svg viewBox='0 0 24 28'>
              <path
                d='M3 2 L3 22 L8.2 17.2 L11.6 25 L15 23.5 L11.7 15.9 L18.6 15.6 Z'
                fill='#fff'
                stroke='#111'
                strokeWidth='1.4'
                strokeLinejoin='round'
              />
            </svg>
          </span>
          <p className={s.sub} aria-live='polite'>
            {caption}
          </p>
          <div className={s.pbar}>
            <button
              type='button'
              className={s.pbb}
              aria-label={t('toggle')}
              onClick={() => {
                if (playing) return setPlaying(false);
                if (clock.current >= TOTAL) seek(0);
                setPlaying(true);
              }}
            >
              {playing ? (
                <Pause className={cx(s.ic, s.f)} aria-hidden />
              ) : (
                <Play className={cx(s.ic, s.f)} aria-hidden />
              )}
            </button>
            <div
              className={s.chs}
              style={{
                gridTemplateColumns: CHAPTERS.map(
                  (at, k) => `${(CHAPTERS[k + 1] ?? TOTAL) - at}fr`
                ).join(' ')
              }}
            >
              {CHAPTERS.map((at, k) => {
                const end = CHAPTERS[k + 1] ?? TOTAL;
                const done = Math.min(1, Math.max(0, (time - at) / (end - at)));
                return (
                  <button
                    key={at}
                    type='button'
                    className={cx(s.ch, scene === k + 1 && s.on)}
                    onClick={() => seek(at)}
                  >
                    <i>
                      <b style={{ width: `${done * 100}%` }} />
                    </i>
                    {t(`chapters.${CHAPTER_KEYS[k]}`)}
                  </button>
                );
              })}
            </div>
            <span className={s.pt}>
              {playback(time)} / {playback(TOTAL)}
            </span>
            <button
              type='button'
              className={s.pbt}
              aria-pressed={sound}
              aria-label={sound ? t('soundOff') : t('soundOn')}
              onClick={() => setSound(!sound)}
            >
              {sound ? (
                <Volume2 className={s.ic} aria-hidden />
              ) : (
                <VolumeX className={s.ic} aria-hidden />
              )}
            </button>
            <button
              type='button'
              className={s.pbt}
              aria-pressed={captions}
              onClick={() => setCaptions(!captions)}
            >
              <MessageSquare className={s.ic} aria-hidden />
              {t('captions')}
            </button>
          </div>
          <audio ref={audio} preload='none' src='/landing-v2/call-en.mp3' />
        </div>
      </div>
    </dialog>
  );
}
