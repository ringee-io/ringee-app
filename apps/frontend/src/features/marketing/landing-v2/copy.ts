import { createTranslator } from 'next-intl';
import copy from '@/i18n/locales/en/landingV2.json';

/**
 * The new home is English-only for now: its copy lives in
 * `i18n/locales/en/landingV2.json`, outside the app's message bundle.
 * A second language adds its own file and a locale here.
 */
export const LANDING_LOCALE = 'en';
export const LANDING_COPY = copy;

export function landingText() {
  return createTranslator({ locale: LANDING_LOCALE, messages: copy });
}

export type LandingText = ReturnType<typeof landingText>;

export function cx(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(' ');
}
