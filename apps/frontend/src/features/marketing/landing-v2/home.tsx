import { Newsreader } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import en from '@/i18n/locales/en/landingV2.json';
import es from '@/i18n/locales/es/landingV2.json';
import { JsonLd, softwareAppJsonLd } from '../components/json-ld';
import {
  languageAlternates,
  localizedHref,
  type MarketingLocale
} from '../locale';
import { buildMetadata } from '../seo';
import { PRICING, SITE_LAST_MODIFIED, SITE_URL } from '../site';
import { LandingPage } from './landing';

const editorial = Newsreader({
  subsets: ['latin'],
  style: 'italic',
  weight: '500',
  variable: '--font-editorial'
});

const messagesByLocale = { en, es };

export function homeMetadata(locale: MarketingLocale) {
  const { meta, hero } = messagesByLocale[locale];
  return buildMetadata({
    title: meta.title.replace('{price}', String(PRICING.organization.price)),
    description: meta.description.replace(
      '{price}',
      String(PRICING.organization.price)
    ),
    ogTitle: `Ringee — ${hero.title} ${hero.accent.replace(/\.$/, '')}`,
    ogDescription: hero.lede,
    languages: languageAlternates('/'),
    modified: SITE_LAST_MODIFIED,
    path: localizedHref('/', locale),
    locale
  });
}

export function HomeEdition({ locale }: { locale: MarketingLocale }) {
  const messages = messagesByLocale[locale];
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone='UTC'>
      <LandingPage className={editorial.variable} locale={locale} />
      <JsonLd
        data={softwareAppJsonLd({
          name: 'Ringee',
          description: messages.meta.description.replace(
            '{price}',
            String(PRICING.organization.price)
          ),
          url: SITE_URL
        })}
      />
    </NextIntlClientProvider>
  );
}
