import { createTranslator } from 'next-intl';
import { getLocale } from 'next-intl/server';
import en from '@/i18n/locales/en/landingV2.json';
import es from '@/i18n/locales/es/landingV2.json';
import type { MarketingLocale } from '../locale';

/** Public marketing copy follows the English/Spanish site locale. */
export async function getLandingCopy(edition?: MarketingLocale) {
  const locale =
    edition ?? ((await getLocale()).startsWith('es') ? 'es' : 'en');
  return { locale, messages: locale === 'es' ? es : en };
}

export async function landingText(locale?: MarketingLocale) {
  return createTranslator(await getLandingCopy(locale));
}
