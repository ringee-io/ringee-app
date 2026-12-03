import type { Locale } from "date-fns";
import { de } from "date-fns/locale/de";
import { enGB } from "date-fns/locale/en-GB";
import { es } from "date-fns/locale/es";
import { fr } from "date-fns/locale/fr";
import { it } from "date-fns/locale/it";
import { nl } from "date-fns/locale/nl";
import { pt } from "date-fns/locale/pt";

/** The app's languages; English (US) is date-fns' own default. */
const DATE_LOCALES: Record<string, Locale> = {
  "en-GB": enGB,
  es,
  fr,
  pt,
  de,
  it,
  nl,
};

/**
 * The date-fns locale of an app locale, for what names months and weekdays
 * itself (the `Calendar`): a regional one ("es-MX") falls back to its
 * language. Undefined for English (US), date-fns' default.
 */
export function dateFnsLocale(locale: string): Locale | undefined {
  return DATE_LOCALES[locale] ?? DATE_LOCALES[locale.split("-")[0]!];
}
