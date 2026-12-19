'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { PRICING } from '../site';
import { cx, LANDING_REQUEST_URL } from './copy';
import { LandingLink } from './navigate';
import s from './landing.module.css';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0
});

/**
 * The plan actions and "Compare my subscription": a per-seat subscription for
 * the team against Ringee's one price. Subscriptions only, never a quote.
 */
export function PricingActions() {
  const t = useTranslations('pricing');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [seats, setSeats] = useState(5);
  const [priceText, setPriceText] = useState('30');
  const price = Math.min(500, Math.max(0, Number(priceText) || 0));

  const solo = seats === 1;
  const other = seats * price;
  const ringee = solo ? PRICING.freelancer.price : PRICING.organization.price;
  const most = Math.max(other, ringee, 1);
  const difference = other - ringee;
  const differenceText =
    difference > 0
      ? t('differenceValue', { amount: money.format(difference) })
      : difference < 0
        ? t('differenceMore', { amount: money.format(-difference) })
        : t('same');
  const bar = (value: number) => ({
    transform: `scaleX(${Math.max(0.015, value / most)})`
  });
  const perMonth: ReactNode = <em>{t('perMonth')}</em>;

  return (
    <>
      <div className={s.prA} data-rv=''>
        <LandingLink className={s.btn} href={LANDING_REQUEST_URL} data-access>
          {t('request')} <ArrowRight className={s.ic} aria-hidden />
        </LandingLink>
        <button
          type='button'
          className={s.lk}
          aria-expanded={open}
          aria-controls={`${id}-calc`}
          onClick={() => setOpen(!open)}
        >
          <span>{t('compare')}</span>
          <ChevronDown className={cx(s.ic, s.cv)} aria-hidden />
        </button>
        <LandingLink className={cx(s.lk, s.dim)} href='/phone-numbers'>
          <span>{t('rates')}</span>
        </LandingLink>
        <LandingLink className={cx(s.lk, s.dim)} href='/pricing'>
          <span>{t('details')}</span>
        </LandingLink>
      </div>
      <div className={s.calc} id={`${id}-calc`} hidden={!open}>
        <div>
          <h3>{t('calcTitle')}</h3>
          <p className={s.cd}>{t('calcText')}</p>
          <div className={s.cf}>
            <div>
              <label htmlFor={`${id}-seats`}>
                {t('seats')} <output>{t('users', { count: seats })}</output>
              </label>
              <input
                type='range'
                id={`${id}-seats`}
                min={1}
                max={30}
                value={seats}
                onChange={(event) =>
                  setSeats(event.currentTarget.valueAsNumber)
                }
              />
            </div>
            <div>
              <label htmlFor={`${id}-price`}>{t('price')}</label>
              <div className={s.money}>
                <span>$</span>
                <input
                  type='number'
                  id={`${id}-price`}
                  min={0}
                  max={500}
                  inputMode='decimal'
                  value={priceText}
                  onChange={(event) => setPriceText(event.currentTarget.value)}
                />
              </div>
            </div>
          </div>
        </div>
        <div className={s.cb}>
          <div>
            <div className={s.cbH}>
              <div>
                <b>{t('perUser')}</b>
                <small>
                  {t('perUserSub', {
                    count: seats,
                    price: money.format(price)
                  })}
                </small>
              </div>
              <strong>
                {money.format(other)} {perMonth}
              </strong>
            </div>
            <div className={s.bar}>
              <i style={bar(other)} />
            </div>
          </div>
          <div>
            <div className={s.cbH}>
              <div>
                <b>{t('ringee')}</b>
                <small>
                  {solo ? t('freelancerSub') : t('organizationSub')}
                </small>
              </div>
              <strong>
                {money.format(ringee)} {perMonth}
              </strong>
            </div>
            <div className={s.bar}>
              <i className={s.cbR} style={bar(ringee)} />
            </div>
          </div>
          <div className={s.cres}>
            <span>{t('difference')}</span>
            <strong>{differenceText}</strong>
          </div>
          <p className={s.cnote}>{solo ? t('noteSolo') : t('note')}</p>
        </div>
      </div>
    </>
  );
}
