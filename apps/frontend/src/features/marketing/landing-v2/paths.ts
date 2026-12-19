export const LANDING_HOME = '/landingv2';
export const LANDING_REQUEST_URL = `${LANDING_HOME}/request-demo`;

export function isLandingPath(path: string) {
  return path === LANDING_HOME || path.startsWith(`${LANDING_HOME}/`);
}

const PAGES = new Set([
  '/',
  '/about',
  '/apps',
  '/byoc',
  '/dialer-sdk',
  '/machine',
  '/open-source',
  '/pricing',
  '/privacy',
  '/request-demo',
  '/sales-dialer',
  '/security',
  '/self-hosted',
  '/support',
  '/terms',
  '/wall-of-love'
]);

const COLLECTIONS = new Set([
  'ai-voice-agents',
  'alternatives',
  'compare',
  'features',
  'integrations',
  'phone-numbers',
  'use-cases'
]);

/** Resolve links between marketing pages within the preview. */
export function landingHref(href: string) {
  if (!href.startsWith('/') || href.startsWith('//')) return href;

  const path = href.split(/[?#]/, 1)[0];
  const [, section] = path.split('/');
  if (!PAGES.has(path) && !COLLECTIONS.has(section)) return href;

  return `${LANDING_HOME}${path === '/' ? '' : path}${href.slice(path.length)}`;
}
