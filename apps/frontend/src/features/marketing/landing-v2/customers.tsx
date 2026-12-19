import Image from 'next/image';
import { TRUSTED_COMPANIES } from '../components/trusted-by';
import type { MarketingLocale } from '../locale';
import { cx, enterDelay } from './copy';
import { landingText } from './copy.server';
import s from './landing.module.css';

/** Customers on the strip, each at the height that matches the others optically. */
const CUSTOMERS: Array<{ name: string; maxHeight: number; maxWidth?: number }> =
  [
    { name: 'Addiuva', maxHeight: 32 },
    { name: 'Digital Cambium', maxHeight: 34 },
    { name: 'FraudOps', maxHeight: 28 },
    { name: 'HandelNine', maxHeight: 28 },
    { name: 'Isle Cebu', maxHeight: 18, maxWidth: 190 }
  ];

/**
 * "Teams already calling with Ringee" and their logos, in grey. In an opening
 * (`enterAt`, in ms) the strip rises in on first paint after the blocks above
 * it; anywhere else it comes into focus as it scrolls into view.
 */
export async function CustomerLogos({
  enterAt,
  locale
}: {
  enterAt?: number;
  locale?: MarketingLocale;
}) {
  const t = await landingText(locale);
  const motion = (offset: number) =>
    enterAt === undefined
      ? { 'data-rv': '' }
      : { className: s.enter, style: enterDelay(enterAt + offset) };

  return (
    <div
      className={cx(s.cl, s.rx)}
      role='group'
      aria-label={t('clients.label')}
    >
      <p {...motion(0)}>{t('clients.teams')}</p>
      <ul>
        {CUSTOMERS.map((customer, k) => {
          const company = TRUSTED_COMPANIES.find(
            (item) => item.name === customer.name
          );
          if (!company) return null;
          return (
            <li key={customer.name} {...motion(40 + k * 70)}>
              <Image
                src={company.darkLogo}
                alt={company.name}
                width={company.width}
                height={company.height}
                sizes='190px'
                style={{
                  maxHeight: customer.maxHeight,
                  maxWidth: customer.maxWidth
                }}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
