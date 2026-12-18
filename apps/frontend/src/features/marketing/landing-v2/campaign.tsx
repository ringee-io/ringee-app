'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Clock, Phone, PhoneOff } from 'lucide-react';
import { cx } from './copy';
import s from './landing.module.css';

const PANES = ['prepare', 'callback', 'resume'] as const;
type Pane = (typeof PANES)[number];

/** Each person keeps one soft colour across the three cards. */
type Tone = 'mint' | 'rose' | 'sky' | 'amber';

const QUEUE: ReadonlyArray<{
  initials: string;
  name: string;
  company: string;
  status: 'booked' | 'now' | 'next' | 'callbackAt';
  tone: Tone;
}> = [
  {
    initials: 'AR',
    name: 'Ana Ríos',
    company: 'Estudio Norte',
    status: 'booked',
    tone: 'rose'
  },
  {
    initials: 'LV',
    name: 'Luis Vega',
    company: 'Grupo Lumen',
    status: 'now',
    tone: 'mint'
  },
  {
    initials: 'CM',
    name: 'Carla Méndez',
    company: 'Vía Clara',
    status: 'next',
    tone: 'sky'
  },
  {
    initials: 'TH',
    name: 'Tomás Herrera',
    company: 'Casa Marea',
    status: 'callbackAt',
    tone: 'amber'
  }
];

const OUTCOMES = ['booked', 'interested', 'callback', 'notInterested'] as const;

function Avatar({
  initials,
  tone,
  large
}: {
  initials: string;
  tone: Tone;
  large?: boolean;
}) {
  return (
    <span className={cx(s.csAv, large && s.lg)} data-tone={tone}>
      {initials}
    </span>
  );
}

/**
 * "Who's next on your list?": three moments of a calling day, each as one
 * product card with a second one floating over it. The cards follow the
 * page's theme, so they read as part of the page rather than a dark slab.
 */
export function CampaignTabs() {
  const t = useTranslations('campaign');
  const [pane, setPane] = useState<Pane>('prepare');
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div className={s.ct}>
      <div
        className={s.tabs}
        role='tablist'
        aria-label={t('tabs')}
        aria-orientation='vertical'
      >
        {PANES.map((name, index) => (
          <button
            key={name}
            ref={(node) => {
              tabs.current[index] = node;
            }}
            type='button'
            role='tab'
            id={`campaign-tab-${name}`}
            aria-selected={pane === name}
            aria-controls={`campaign-pane-${name}`}
            tabIndex={pane === name ? 0 : -1}
            data-rv=''
            className={cx(s.ctTab, pane === name && s.on)}
            onClick={() => setPane(name)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : PANES.length - 1;
              const next = (index + step) % PANES.length;
              tabs.current[next]?.focus();
              setPane(PANES[next]);
            }}
          >
            <b>{t(name)}</b>
            <span>{t(`${name}Text`)}</span>
          </button>
        ))}
      </div>

      <div className={s.cs} role='group' aria-label={t('window')} data-rv='120'>
        <div
          id='campaign-pane-prepare'
          role='tabpanel'
          aria-labelledby='campaign-tab-prepare'
          className={cx(s.csP, pane === 'prepare' && s.on)}
        >
          <div className={cx(s.csCard, s.csMain)}>
            <div className={s.csHead}>
              <div>
                <b>{t('queue')}</b>
                <small>{t('campaign')}</small>
              </div>
              <span className={s.csPill}>{t('toCall')}</span>
            </div>
            <ul className={s.csList}>
              {QUEUE.map((lead) => (
                <li
                  key={lead.name}
                  className={cx(
                    s.csRow,
                    lead.status === 'booked' && s.csDone,
                    lead.status === 'now' && s.csNow
                  )}
                >
                  <Avatar initials={lead.initials} tone={lead.tone} />
                  <div>
                    <b>{lead.name}</b>
                    <small>{lead.company}</small>
                  </div>
                  <span
                    className={cx(
                      s.csPill,
                      lead.status === 'booked' && s.csOk,
                      lead.status === 'now' && s.csLive,
                      lead.status === 'callbackAt' && s.csWa
                    )}
                  >
                    {lead.status === 'booked' && (
                      <Check className={s.ic} aria-hidden />
                    )}
                    {lead.status === 'callbackAt' && (
                      <Clock className={s.ic} aria-hidden />
                    )}
                    {t(lead.status)}
                  </span>
                </li>
              ))}
            </ul>
            <p className={s.csMore}>{t('moreToday')}</p>
          </div>

          <div className={cx(s.csCard, s.csFloat)}>
            <div className={s.csWho}>
              <Avatar initials='LV' tone='mint' large />
              <div>
                <strong>Luis Vega</strong>
                <span>{t('luisRole')}</span>
              </div>
            </div>
            <div className={s.csLast}>
              <small>{t('lastTime')}</small>
              <p>{t('lastNote')}</p>
            </div>
            <div className={s.csActs}>
              <span className={cx(s.csBtn, s.csRing)}>
                <Phone className={s.ic} aria-hidden />
                {t('callLuis')}
              </span>
              <span className={cx(s.csBtn, s.csGhost)}>{t('skip')}</span>
            </div>
          </div>
        </div>

        <div
          id='campaign-pane-callback'
          role='tabpanel'
          aria-labelledby='campaign-tab-callback'
          className={cx(s.csP, pane === 'callback' && s.on)}
        >
          <div className={cx(s.csCard, s.csMain)}>
            <div className={s.csHead}>
              <div className={s.csWhoS}>
                <Avatar initials='LV' tone='mint' />
                <div>
                  <b>Luis Vega</b>
                  <small>Grupo Lumen</small>
                </div>
              </div>
              <span className={s.csEnd}>
                <PhoneOff className={s.ic} aria-hidden />
                {t('ended')} · 3:02
              </span>
            </div>
            <div className={s.csBody}>
              <p className={s.csLbl}>{t('outcome')}</p>
              <div className={s.csOc}>
                {OUTCOMES.map((outcome) => (
                  <span
                    key={outcome}
                    className={cx(outcome === 'callback' && s.on)}
                  >
                    {t(`outcomes.${outcome}`)}
                    {outcome === 'callback' && (
                      <Check className={s.ic} aria-hidden />
                    )}
                  </span>
                ))}
              </div>
              <p className={cx(s.csLbl, s.csGap)}>{t('note')}</p>
              <div className={s.csField}>{t('noteValue')}</div>
            </div>
          </div>

          <div className={cx(s.csCard, s.csFloat)}>
            <div className={s.csTicket}>
              <span className={s.csDate} aria-hidden>
                <small>{t('dateMonth')}</small>
                <b>{t('dateDay')}</b>
                <i>{t('dateWeekday')}</i>
              </span>
              <div>
                <strong>{t('callbackWhen')}</strong>
                <span>{t('tomorrow')}</span>
              </div>
            </div>
            <div className={cx(s.csActs, s.csEndRow)}>
              <span className={s.csBtn}>{t('saveNext')}</span>
            </div>
          </div>
        </div>

        <div
          id='campaign-pane-resume'
          role='tabpanel'
          aria-labelledby='campaign-tab-resume'
          className={cx(s.csP, pane === 'resume' && s.on)}
        >
          <div className={s.csStack}>
            <div className={s.csSticky}>
              <small>{t('lastNoteLabel')}</small>
              <p>{t('noteValue')}</p>
            </div>

            <div className={cx(s.csCard, s.csPad)}>
              <div className={s.csWho}>
                <Avatar initials='LV' tone='mint' large />
                <div>
                  <strong>Luis Vega</strong>
                  <span>{t('luisRole')}</span>
                </div>
              </div>
              <span className={cx(s.csPill, s.csWa, s.csDue)}>
                <Clock className={s.ic} aria-hidden />
                {t('callbackToday')}
              </span>
              <p className={cx(s.csLbl, s.csGap)}>{t('activity')}</p>
              <ul className={s.csTl}>
                <li>
                  <span className={cx(s.csDot, s.csOk)}>
                    <Phone className={s.ic} aria-hidden />
                  </span>
                  <div>
                    <b>{t('outbound')} · 3:02</b>
                    <small>{t('outboundWhen')}</small>
                  </div>
                </li>
                <li>
                  <span className={s.csDot}>
                    <Phone className={s.ic} aria-hidden />
                  </span>
                  <div>
                    <b>{t('noAnswer')} · 0:25</b>
                    <small>{t('noAnswerWhen')}</small>
                  </div>
                </li>
              </ul>
              <div className={s.csActs}>
                <span className={cx(s.csBtn, s.csRing)}>
                  <Phone className={s.ic} aria-hidden />
                  {t('callLuis')}
                </span>
                <span className={cx(s.csBtn, s.csGhost)}>
                  {t('openContact')}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
