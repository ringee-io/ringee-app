'use client';

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { Calendar, FileText, Phone } from 'lucide-react';
import { cx } from './copy';
import { RingeeLogo } from './logo';
import { useSeen } from './shell';
import s from './landing.module.css';

/**
 * Ringee in the middle: the call and its note go to the CRM, the meeting goes
 * to the calendar. The lines leave Ringee once a third of it is on screen.
 */
export function IntegrationsDiagram() {
  const t = useTranslations('integrations');
  const [ref, seen] = useSeen<HTMLDivElement>(0.35);
  return (
    <div
      ref={ref}
      className={cx(s.ig, seen && s.on)}
      role='img'
      aria-label={t('label')}
    >
      <div className={s.igc} data-rv=''>
        <div className={s.igcH}>
          <Image
            className={s.crmLogo}
            src='/companies/hubspot.svg'
            alt='HubSpot'
            width={85}
            height={24}
            unoptimized
          />
          <span>{t('people')}</span>
        </div>
        <div className={s.igp}>
          <span className={s.av2}>AR</span>
          <div>
            <b>Ana Ríos</b>
            <small>Estudio Norte</small>
          </div>
        </div>
        <div className={cx(s.igr, s.hit)}>
          <Phone className={s.ic} aria-hidden />
          <div>
            <b>{t('call')}</b>
            <small>{t('outcome')}</small>
          </div>
        </div>
        <div className={cx(s.igr, s.hit)}>
          <FileText className={s.ic} aria-hidden />
          <div>
            <b>{t('note')}</b>
            <small>{t('noteValue')}</small>
          </div>
        </div>
      </div>
      <div className={s.ln} data-rv=''>
        <svg viewBox='0 0 128 24' aria-hidden>
          <path pathLength={1} d='M122 12H8M14 6L8 12l6 6' />
        </svg>
        <span>{t('toCrm')}</span>
      </div>
      <div className={cx(s.igc, s.rg)} data-rv=''>
        <div className={s.igcH}>
          <span className={s.rgLogo}>
            <RingeeLogo />
          </span>
          <span>{t('activity')}</span>
        </div>
        <div className={s.igp}>
          <span className={s.av2}>AR</span>
          <div>
            <b>Ana Ríos</b>
            <small>Estudio Norte</small>
          </div>
        </div>
        <div className={s.igr}>
          <Phone className={s.ic} aria-hidden />
          <div>
            <b>{t('call')}</b>
            <small>{t('savedBy')}</small>
          </div>
        </div>
        <div className={cx(s.igr, s.evt)}>
          <Calendar className={s.ic} aria-hidden />
          <div>
            <b>{t('meeting')}</b>
            <small>{t('demo')}</small>
          </div>
        </div>
      </div>
      <div className={s.ln} data-rv=''>
        <svg viewBox='0 0 128 24' aria-hidden>
          <path pathLength={1} d='M6 12H120M114 6l6 6-6 6' />
        </svg>
        <span>{t('toCalendar')}</span>
      </div>
      <div className={s.igc} data-rv=''>
        <div className={s.igcH}>
          <b>
            <Calendar className={s.ic} aria-hidden />
            Google Calendar
          </b>
          <span>{t('day')}</span>
        </div>
        <div className={s.cal}>
          <div className={s.calR}>
            <span>9:00</span>
          </div>
          <div className={s.calR}>
            <span>10:00</span>
            <div className={s.ev}>
              <b>{t('event')}</b>
              <small>{t('eventTime')}</small>
            </div>
          </div>
          <div className={s.calR}>
            <span>11:00</span>
          </div>
        </div>
      </div>
    </div>
  );
}
