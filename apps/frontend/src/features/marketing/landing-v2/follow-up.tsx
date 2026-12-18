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
  ArrowRight,
  CalendarCheck,
  CalendarPlus,
  CalendarSync,
  PhoneCall,
  PhoneForwarded,
  type LucideIcon
} from 'lucide-react';
import { cx } from './copy';
import { LandingLink } from './navigate';
import s from './landing.module.css';

/**
 * The order the flow lights up in: the meeting, the reminder call, the yes,
 * then the no that moves it. It ends with both outcomes lit, since each one
 * leaves the lead and the team an email.
 */
const STEPS = [
  'booked',
  'reminder',
  'confirmed',
  'reschedule',
  'moved'
] as const;
export type Step = (typeof STEPS)[number];
type Phase = Step | 'all';

const ICONS: Record<Step, LucideIcon> = {
  booked: CalendarPlus,
  reminder: PhoneCall,
  confirmed: CalendarCheck,
  reschedule: PhoneForwarded,
  moved: CalendarSync
};

/** How long each step stays lit, in ms. */
const DWELL: Record<Step, number> = {
  booked: 1600,
  reminder: 1800,
  confirmed: 2400,
  reschedule: 1800,
  moved: 2400
};

/** Whether the element is on screen now. */
function useOnScreen<T extends Element>(threshold: number) {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!('IntersectionObserver' in window)) {
      setOn(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setOn(entry.isIntersecting),
      { threshold }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [threshold]);
  return [ref, on] as const;
}

/**
 * What happens after a meeting is booked: the AI agent calls to confirm, and
 * the meeting either stays (confirmed) or moves on the same call. In both
 * cases the lead and the member the meeting is with get an email
 * (AGENT-017, AGENT-020, AGENT-021). The flow plays once when it comes into
 * view and rests with both outcomes lit.
 */
export function FollowUpFlow() {
  const t = useTranslations('followUp');
  const [ref, onScreen] = useOnScreen<HTMLDivElement>(0.6);
  const [phase, setPhase] = useState<Phase>('booked');

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      setPhase('all');
  }, []);

  const advance = () =>
    setPhase((now) =>
      now === 'all' || now === 'moved' ? 'all' : STEPS[STEPS.indexOf(now) + 1]
    );

  const all = phase === 'all';
  const at = all ? STEPS.length : STEPS.indexOf(phase);
  const yes = all || phase === 'confirmed';
  const no = all || phase === 'reschedule' || phase === 'moved';
  const active: Record<Step, boolean> = {
    booked: phase === 'booked',
    reminder: phase === 'reminder',
    confirmed: yes,
    reschedule: phase === 'reschedule',
    moved: all || phase === 'moved'
  };
  const done: Record<Step, boolean> = {
    booked: at > 0,
    reminder: at > 1,
    confirmed: false,
    reschedule: all || phase === 'moved',
    moved: false
  };
  const bold = { b: (chunks: ReactNode) => <b>{chunks}</b> };

  function renderNode(node: Step) {
    const Icon = ICONS[node];
    return (
      <div
        data-step={node}
        className={cx(s.fn, active[node] && s.on, done[node] && s.dn)}
      >
        <span className={s.fnI}>
          <Icon className={s.ic} aria-hidden />
        </span>
        <span>
          <b>{t(`nodes.${node}`)}</b>
          <small>{t(`nodes.${node}Meta`)}</small>
        </span>
        {phase === node && (
          <i
            aria-hidden
            className={cx(s.fnBar, !onScreen && s.fuPause)}
            style={{ '--dur': `${DWELL[node]}ms` } as CSSProperties}
            onAnimationEnd={advance}
          />
        )}
      </div>
    );
  }

  return (
    <div className={s.fu}>
      <div className={s.fmS} data-rv=''>
        <div ref={ref} className={s.fm} role='group' aria-label={t('flow')}>
          <span aria-hidden className={cx(s.fw, s.fwA, at > 0 && s.on)} />
          <span aria-hidden className={cx(s.fw, s.fwT, at > 1 && s.on)} />
          <span aria-hidden className={cx(s.fk, s.fkY, yes && s.on)} />
          <span aria-hidden className={cx(s.fw, s.fwY, yes && s.on)} />
          <span aria-hidden className={cx(s.fk, s.fkN, no && s.on)} />
          <span aria-hidden className={cx(s.fw, s.fwN, no && s.on)} />
          <span
            aria-hidden
            className={cx(s.fw, s.fwB, (all || phase === 'moved') && s.on)}
          />

          {/* Read in the order the call goes: each answer before its outcome. */}
          {renderNode('booked')}
          {renderNode('reminder')}
          <span className={cx(s.fuQ, s.fuQY, yes && s.on)}>
            <span>{t('yes')}</span>
          </span>
          {renderNode('confirmed')}
          <span className={cx(s.fuQ, s.fuQN, no && s.on)}>
            <span>{t('no')}</span>
          </span>
          {renderNode('reschedule')}
          {renderNode('moved')}
        </div>
      </div>

      {/*
        PARKED: the product window that showed each step (booking, reminder
        call, confirmation, new time, moved meeting with the emails). It lives,
        unrendered, in `follow-up-panel.tsx`. To show it again:
          1. import { FollowUpPanel } from './follow-up-panel';
          2. mount it here:
             <FollowUpPanel
               step={phase === 'all' ? 'moved' : phase}
               seen={onScreen}
               onChoose={setPhase}
             />
          3. Make the nodes clickable again (setPhase on click, role='tab',
             cursor: pointer on `.fn`) and loop the autoplay instead of
             resting on 'all', so every scene gets its turn.
      */}

      <div className={s.fuN} data-rv=''>
        <p>{t.rich('fine', bold)}</p>
        <LandingLink className={s.lk} href='/ai-voice-agents'>
          <span>{t('setup')}</span>
          <ArrowRight className={s.ic} aria-hidden />
        </LandingLink>
      </div>
    </div>
  );
}
