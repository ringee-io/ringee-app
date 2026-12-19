import { isLandingPath } from './landing-v2/paths';

const STORAGE_KEY = 'ringee:marketing-entry';
const SEARCH_ENGINE =
  /^(?:(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?|(?:www\.)?(?:bing|duckduckgo|ecosia|baidu)\.com|search\.(?:yahoo\.com|brave\.com)|(?:www\.)?yandex\.(?:com|ru))$/;

type Attribution = {
  landingPath: string;
  acquisitionChannel:
    | 'organic_search'
    | 'paid'
    | 'referral'
    | 'direct'
    | 'campaign';
};

function classify(): Attribution['acquisitionChannel'] {
  const params = new URLSearchParams(window.location.search);
  const medium = params.get('utm_medium')?.toLowerCase();
  if (
    ['gclid', 'gbraid', 'wbraid', 'msclkid'].some((name) => params.has(name)) ||
    (medium && /^(cpc|ppc|paid|paid[_-].+|display)$/.test(medium))
  )
    return 'paid';
  if (medium === 'organic' || medium === 'organic_search')
    return 'organic_search';
  if (medium || params.has('utm_source')) return 'campaign';
  if (document.referrer) {
    const host = new URL(document.referrer).hostname;
    if (SEARCH_ENGINE.test(host)) return 'organic_search';
    if (
      host !== window.location.hostname &&
      host !== 'ringee.io' &&
      !host.endsWith('.ringee.io')
    )
      return 'referral';
  }
  return 'direct';
}

/** The original public entry in this tab. Only a path and a channel leave the browser. */
export function marketingAttribution(): Attribution | undefined {
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  if (!isLandingPath(path) || path.length > 64) return;
  const current = { landingPath: path, acquisitionChannel: classify() };
  try {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved) as Attribution;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage can be unavailable in embedded or private browsers.
  }
  return current;
}
