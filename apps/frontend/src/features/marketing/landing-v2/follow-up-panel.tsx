'use client';

/*
 * PARKED (2026-12-18): the product window that used to sit under the AI
 * follow-up flow. It was taken off the page on request and is kept here, not
 * rendered, in case it comes back. Its styles stay in `landing.module.css`
 * (".fuW…" block) and its copy in `followUp.panel` of `landingV2.json`.
 * How to mount it again is written where it went, in `follow-up.tsx`.
 */

import type { CSSProperties, ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  CalendarCheck,
  CalendarSync,
  Check,
  ChevronRight,
  Mail,
  PhoneCall,
  PhoneForwarded,
  Users,
  type LucideIcon
} from 'lucide-react';
import { cx } from './copy';
import type { Step } from './follow-up';
import s from './landing.module.css';

/** Brings the blocks of a step in one after another. */
const order = (k: number) => ({ '--k': k }) as CSSProperties;

/**
 * One scene per step of the flow: the booking, the reminder call, the yes,
 * the new time on the same call, and the moved meeting with everyone told.
 * `seen` starts the staggered entrance; `onChoose` is what Ana's two answers
 * on the reminder scene call.
 */
export function FollowUpPanel({
  step,
  seen,
  onChoose
}: {
  step: Step;
  seen: boolean;
  onChoose: (step: Step) => void;
}) {
  const t = useTranslations('followUp.panel');
  const flow = useTranslations('followUp');

  return (
    <div className={s.fuWs} data-rv='120'>
      <div className={cx(s.fuW, s.prod)}>
        <div className={s.fuC} role='group' aria-label={t('window')}>
          <div className={s.cwH}>
            <div>
              <span className={s.mut}>{t('meetings')}</span>
              <ChevronRight className={s.ic} aria-hidden />
              <b>{t('meeting')}</b>
            </div>
            <span
              className={cx(
                s.chip,
                step === 'confirmed' || step === 'moved'
                  ? s.chipOk
                  : step === 'booked'
                    ? s.chipGr
                    : s.chipWa
              )}
            >
              {t(`status.${step}`)}
            </span>
          </div>

          <div className={cx(s.fuB, seen && s.seen)}>
            {/* Booked: the meeting, and what Ringee does next. */}
            <Scene step='booked' current={step}>
              <div>
                <p className={cx(s.lbl, s.fx)} style={order(0)}>
                  {t('booked.label')}
                </p>
                <div className={cx(s.fuM, s.fx)} style={order(0)}>
                  <div className={s.fuMd}>{t('booked.date')}</div>
                  <div className={cx(s.mono, s.mut)}>{t('booked.time')}</div>
                  <div className={s.fuMn}>{t('meeting')}</div>
                  <dl className={s.fuMp}>
                    <dt>{t('booked.guest')}</dt>
                    <dd>Ana Ríos</dd>
                    <dt>{t('booked.with')}</dt>
                    <dd>Alex Rivera</dd>
                    <dt>{t('booked.calendarLabel')}</dt>
                    <dd>{t('booked.calendar')}</dd>
                  </dl>
                  <div className={s.fuMc}>
                    <span className={cx(s.chip, s.chipGr)}>
                      {t('booked.attendance')}
                    </span>
                  </div>
                </div>
              </div>
              <div>
                <p className={cx(s.lbl, s.fx)} style={order(1)}>
                  {t('booked.next')}
                </p>
                <Row
                  k={1}
                  icon={Mail}
                  title={t('booked.invite')}
                  note={t('booked.inviteNote')}
                />
                <Row
                  k={2}
                  icon={Users}
                  title={t('booked.team')}
                  note={t('booked.teamNote')}
                  team={t('team')}
                />
                <Row
                  k={3}
                  icon={PhoneCall}
                  title={t('booked.planned')}
                  note={t('booked.plannedNote')}
                />
              </div>
            </Scene>

            {/* The reminder call asks, and Ana's answer picks the branch. */}
            <Scene step='reminder' current={step}>
              <div>
                <div className={cx(s.fuCall, s.fx)} style={order(0)}>
                  <span className={s.fuRi}>
                    <PhoneCall className={s.ic} aria-hidden />
                  </span>
                  <div>
                    <b>{t('reminder.call')}</b>
                    <small>{t('reminder.when')}</small>
                  </div>
                  <span className={s.fuLive}>{t('reminder.live')}</span>
                </div>
                <Turn k={1} ai who={t('reminderAgent')}>
                  {t('reminder.ask')}
                </Turn>
              </div>
              <div>
                <p className={cx(s.lbl, s.fx)} style={order(2)}>
                  {t('reminder.answers')}
                </p>
                <button
                  type='button'
                  className={cx(s.fuA, s.fx)}
                  style={order(2)}
                  onClick={() => onChoose('confirmed')}
                >
                  <span>
                    <b>{flow('yes')}</b>
                    <small>{t('reminder.yesNext')}</small>
                  </span>
                  <ArrowRight className={s.ic} aria-hidden />
                </button>
                <button
                  type='button'
                  className={cx(s.fuA, s.fx)}
                  style={order(3)}
                  onClick={() => onChoose('reschedule')}
                >
                  <span>
                    <b>{flow('no')}</b>
                    <small>{t('reminder.noNext')}</small>
                  </span>
                  <ArrowRight className={s.ic} aria-hidden />
                </button>
              </div>
            </Scene>

            {/* Yes: attendance recorded, the lead and the team told. */}
            <Scene step='confirmed' current={step}>
              <div>
                <Turn k={0} who='Ana'>
                  {t('confirmed.say')}
                </Turn>
                <Turn k={1} ai who={t('reminderAgent')}>
                  {t('confirmed.reply')}
                </Turn>
                <Tool k={2} icon={Check}>
                  {t('confirmed.recorded')}
                </Tool>
                <div className={cx(s.fuMs, s.fx)} style={order(5)}>
                  <span className={s.fuRi}>
                    <CalendarCheck className={s.ic} aria-hidden />
                  </span>
                  <div>
                    <b>{t('meeting')}</b>
                    <small>{t('confirmed.meetingNote')}</small>
                  </div>
                  <span className={cx(s.chip, s.chipOk)}>
                    {t('status.confirmed')}
                  </span>
                </div>
              </div>
              <div>
                <p className={cx(s.lbl, s.fx)} style={order(3)}>
                  {t('notified')}
                </p>
                <Email
                  k={3}
                  subject={t('confirmed.subject')}
                  headline={t('confirmed.headline')}
                  rows={[
                    [t('email.when'), t('confirmed.whenValue')],
                    [t('email.with'), 'Alex Rivera']
                  ]}
                  from={t('email.from')}
                />
                <Recipients k={4} label={t('email.sentTo')} team={t('team')} />
              </div>
            </Scene>

            {/* No: the same call goes to scheduling, which offers times. */}
            <Scene step='reschedule' current={step}>
              <div>
                <Turn k={0} who='Ana'>
                  {t('reschedule.say')}
                </Turn>
                <Tool k={1} icon={PhoneForwarded}>
                  {t('reschedule.handoff')}
                </Tool>
                <Turn k={2} ai who={t('schedulingAgent')}>
                  {t('reschedule.offer')}
                </Turn>
                <Turn k={3} who='Ana'>
                  {t('reschedule.pick')}
                </Turn>
              </div>
              <div>
                <p className={cx(s.lbl, s.fx)} style={order(2)}>
                  {t('reschedule.slots')}
                </p>
                {(['slot1', 'slot2', 'slot3'] as const).map((slot, k) => (
                  <div
                    key={slot}
                    className={cx(s.fuSl, s.fx, k === 0 && s.on)}
                    style={order(k === 0 ? 4 : 2)}
                  >
                    <span className={s.mono}>{t(`reschedule.${slot}`)}</span>
                    {k === 0 && (
                      <span className={cx(s.chip, s.chipOk)}>
                        <Check className={s.ic} aria-hidden />
                        {t('reschedule.chosen')}
                      </span>
                    )}
                  </div>
                ))}
                <p className={cx(s.fuSn, s.fx)} style={order(3)}>
                  {t('reschedule.slotsNote')}
                </p>
              </div>
            </Scene>

            {/* Moved: one new time on every calendar, and everyone told. */}
            <Scene step='moved' current={step}>
              <div>
                <Turn k={0} ai who={t('schedulingAgent')}>
                  {t('moved.say')}
                </Turn>
                <div className={cx(s.fuK, s.fx)} style={order(1)}>
                  <span className={s.fuKh} style={{ gridColumn: 2 }}>
                    {t('moved.thu')}
                  </span>
                  <span className={s.fuKh} style={{ gridColumn: 3 }}>
                    {t('moved.fri')}
                  </span>
                  {['9:00', '10:00', '11:00', '12:00'].map((hour, k) => (
                    <span
                      key={hour}
                      className={s.fuKr}
                      style={{ gridRow: k + 2 }}
                    >
                      <span className={s.mono}>{hour}</span>
                    </span>
                  ))}
                  <span className={cx(s.fuKe, s.fuOld)}>
                    <b>{t('moved.demo')}</b>
                    <small>{t('moved.was')}</small>
                  </span>
                  <span className={cx(s.fuKe, s.fuNew)}>
                    <b>{t('moved.demo')}</b>
                    <small>11:00 – 11:30 AM · Ana Ríos</small>
                  </span>
                </div>
              </div>
              <div>
                <p className={cx(s.lbl, s.fx)} style={order(2)}>
                  {t('moved.everyone')}
                </p>
                <Email
                  k={2}
                  subject={t('moved.subject')}
                  headline={t('moved.headline')}
                  rows={[
                    [t('email.when'), t('moved.whenValue')],
                    [t('email.was'), t('moved.wasValue')],
                    [t('email.with'), 'Alex Rivera']
                  ]}
                  from={t('email.from')}
                />
                <Recipients k={3} label={t('email.sentTo')} team={t('team')} />
                <Row
                  k={4}
                  icon={CalendarSync}
                  title={t('moved.invite')}
                  note={t('moved.inviteNote')}
                />
                <Row
                  k={4}
                  icon={PhoneCall}
                  title={t('moved.reminder')}
                  note={t('moved.reminderNote')}
                />
              </div>
            </Scene>
          </div>
        </div>
      </div>
    </div>
  );
}

function Scene({
  step,
  current,
  children
}: {
  step: Step;
  current: Step;
  children: ReactNode;
}) {
  return (
    <div
      id={`follow-up-step-${step}`}
      className={cx(s.fuS, step === current && s.on)}
    >
      {children}
    </div>
  );
}

function Turn({
  k,
  who,
  ai,
  children
}: {
  k: number;
  who: string;
  ai?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx(s.fuTn, s.fx)} style={order(k)}>
      <div className={cx(s.fuWho, ai && s.ai)}>{who}</div>
      <p>{children}</p>
    </div>
  );
}

function Tool({
  k,
  icon: Icon,
  children
}: {
  k: number;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className={cx(s.fuTool, s.fx)} style={order(k)}>
      <Icon className={s.ic} aria-hidden />
      {children}
    </div>
  );
}

function Row({
  k,
  icon: Icon,
  title,
  note,
  team
}: {
  k: number;
  icon: LucideIcon;
  title: string;
  note: string;
  team?: string;
}) {
  return (
    <div className={cx(s.fuRow, s.fx)} style={order(k)}>
      <span className={s.fuRi}>
        <Icon className={s.ic} aria-hidden />
      </span>
      <div>
        <b>
          {title}
          {team && <span className={cx(s.chip, s.chipOk)}>{team}</span>}
        </b>
        <small>{note}</small>
      </div>
    </div>
  );
}

function Email({
  k,
  subject,
  headline,
  rows,
  from
}: {
  k: number;
  subject: string;
  headline: string;
  rows: Array<[string, string]>;
  from: string;
}) {
  return (
    <div className={cx(s.fuE, s.fx)} style={order(k)}>
      <div className={s.fuEf}>
        <Mail className={s.ic} aria-hidden />
        {from}
      </div>
      <div className={s.fuEs}>{subject}</div>
      <div className={s.fuEh}>{headline}</div>
      <dl className={s.fuEd}>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Recipients({
  k,
  label,
  team
}: {
  k: number;
  label: string;
  team: string;
}) {
  return (
    <div className={cx(s.fuTo, s.fx)} style={order(k)}>
      <span className={s.mut}>{label}</span>
      <span className={s.fuP}>
        <Mail className={s.ic} aria-hidden />
        Ana Ríos
      </span>
      <span className={cx(s.fuP, s.tm)}>
        <Users className={s.ic} aria-hidden />
        Alex Rivera · {team}
      </span>
    </div>
  );
}
