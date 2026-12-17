const UPDATE_ORIGIN = 'https://ringee.invalid';
const YOUTUBE_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'www.youtube-nocookie.com'
];

export function sidebarUpdateHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const path = value.trim();
  if (!path.startsWith('/') || path.startsWith('//')) return null;

  try {
    const url = new URL(path, UPDATE_ORIGIN);
    if (url.origin !== UPDATE_ORIGIN || url.pathname.startsWith('//')) {
      return null;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function youtubeVideoId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;

  let id: string | null | undefined;
  if (url.hostname === 'youtu.be') {
    id = url.pathname.slice(1).replace(/\/$/, '');
  } else if (YOUTUBE_HOSTS.includes(url.hostname)) {
    id =
      url.pathname === '/watch'
        ? url.searchParams.get('v')
        : url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)\/?$/)?.[1];
  }

  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
