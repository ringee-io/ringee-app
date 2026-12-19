'use client';

import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type ReactNode
} from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight, ArrowUp, Check } from 'lucide-react';
import { RingeeMark } from '@ringee/frontend-shared/components/ringee-mark';
import {
  ChatGptLogo,
  ClaudeLogo,
  GrokLogo,
  HermesLogo
} from '../components/agent-logos';
import { cx } from './copy';
import { LandingLink } from './navigate';
import s from './landing.module.css';

const ASSISTANTS: Array<{
  id: string;
  name: string;
  Logo: ComponentType<{ className?: string }>;
}> = [
  { id: 'claude', name: 'Claude', Logo: ClaudeLogo },
  { id: 'chatgpt', name: 'ChatGPT', Logo: ChatGptLogo },
  { id: 'hermes', name: 'Hermes', Logo: HermesLogo },
  { id: 'grok', name: 'Grok', Logo: GrokLogo }
];

/** Sample week per rep: calls, answered and meetings (fictitious data). */
const REPS = [
  { name: 'Alex Rivera', calls: 142, answered: 38, meetings: 9 },
  { name: 'Sam Torres', calls: 118, answered: 41, meetings: 7 },
  { name: 'Lucía Paredes', calls: 96, answered: 33, meetings: 4 }
];

const step = (k: number) => ({ '--k': k }) as CSSProperties;

/**
 * Ringee with your AI: choose an assistant on the left; on the right a neutral
 * chat (it imitates no assistant's interface) asks Ringee about the team's
 * week and then asks for the next step. Its messages arrive one by one the
 * first time it scrolls into view.
 */
export function Assistants() {
  const t = useTranslations('ai');
  const [chosen, setChosen] = useState(ASSISTANTS[0]);
  const [swap, setSwap] = useState(0);
  const chat = useRef<HTMLDivElement>(null);
  const [hold, setHold] = useState(false);
  const top = Math.max(...REPS.map((rep) => rep.meetings));
  const bold = { b: (chunks: ReactNode) => <b>{chunks}</b> };

  // Held back only when it starts below the screen; already in view, or with
  // reduced motion, the whole conversation is there and still.
  useEffect(() => {
    const node = chat.current;
    if (
      !node ||
      !('IntersectionObserver' in window) ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      node.getBoundingClientRect().top <= window.innerHeight
    )
      return;
    setHold(true);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setHold(false);
        observer.disconnect();
      },
      { threshold: 0.35 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={s.iaB}>
      <div className={s.iaL}>
        <p className={s.iaH} data-rv=''>
          {t('choose')}
        </p>
        <div role='group' aria-label={t('group')}>
          {ASSISTANTS.map((assistant) => (
            <button
              key={assistant.id}
              type='button'
              className={s.iaP}
              aria-pressed={chosen.id === assistant.id}
              data-rv=''
              onClick={() => {
                setChosen(assistant);
                setSwap((n) => n + 1);
              }}
            >
              <assistant.Logo className={s.iaLogo} />
              {assistant.name}
            </button>
          ))}
        </div>
        <p className={s.iaAny} data-rv=''>
          {t('any')}
        </p>
        <ul className={s.iaPts} data-rv=''>
          <li>{t.rich('account', bold)}</li>
          <li>{t.rich('scope', bold)}</li>
        </ul>
        <LandingLink className={s.lk} href='/integrations/mcp' data-rv=''>
          <span>{t('connect')}</span>
          <ArrowRight className={s.ic} aria-hidden />
        </LandingLink>
      </div>
      <div className={s.iaR}>
        <div
          ref={chat}
          className={cx(s.iaChat, hold && s.wait, swap > 0 && s.swap)}
          role='img'
          aria-label={t('chat')}
          data-rv='160'
        >
          <div className={s.iaTop} key={swap}>
            <span className={s.iaWho}>
              <chosen.Logo className={s.iaLogo} />
              <span>{chosen.name}</span>
            </span>
            <span className={s.iaCon}>{t('connected')}</span>
          </div>
          <div className={s.iaBody}>
            <p className={cx(s.iaM, s.iaU)} style={step(0)}>
              {t('ask')}
            </p>
            <p className={cx(s.iaM, s.iaTool)} style={step(1)}>
              <RingeeMark className={s.iaRg} />
              {t('analytics')}
            </p>
            <div className={cx(s.iaM, s.iaA)} style={step(2)}>
              <p>{t.rich('answer', bold)}</p>
              <div className={s.iaTw}>
                <table className={s.iaT}>
                  <thead>
                    <tr>
                      <th>{t('rep')}</th>
                      <th>{t('calls')}</th>
                      <th>{t('answered')}</th>
                      <th>{t('meetings')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {REPS.map((rep) => (
                      <tr key={rep.name}>
                        <td>{rep.name}</td>
                        <td>{rep.calls}</td>
                        <td>{rep.answered}%</td>
                        <td>
                          <span
                            className={s.iaBar}
                            style={
                              { '--v': rep.meetings / top } as CSSProperties
                            }
                          />
                          {rep.meetings}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className={s.iaS}>{t('best')}</p>
            </div>
            <p className={cx(s.iaM, s.iaU)} style={step(3)}>
              {t('followUp')}
            </p>
            <p className={cx(s.iaM, s.iaTool)} style={step(4)}>
              <RingeeMark className={s.iaRg} />
              {t('search')}
            </p>
            <p className={cx(s.iaM, s.iaA)} style={step(5)}>
              <span>
                <span className={s.iaOk}>
                  <Check className={s.ic} aria-hidden />
                </span>
                {t('done')}
              </span>
            </p>
          </div>
          <div className={s.iaIn}>
            <span>{t('input', { name: chosen.name })}</span>
            <span className={s.iaSend}>
              <ArrowUp className={s.ic} aria-hidden />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
