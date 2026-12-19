import type { CSSProperties } from 'react';

export { LANDING_HOME, LANDING_REQUEST_URL } from './paths';

export function cx(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(' ');
}

/** An opening block rises in on first paint, this long after the page. */
export const enterDelay = (ms: number) =>
  ({ '--rv-d': `${ms}ms` }) as CSSProperties;
