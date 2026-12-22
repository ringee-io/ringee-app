import { randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { apiServer } from '@ringee/frontend-shared/lib/api.server';
import { getLocale, getTranslations } from 'next-intl/server';

export const dynamic = 'force-dynamic';

const DEFAULT_API = 'https://api.ringee.io';
const NO_STORE = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer'
};

export async function GET(request: NextRequest) {
  const t = await getTranslations('crm.pipedriveDialer');
  const api = new URL(process.env.NEXT_PUBLIC_API_URL || DEFAULT_API).origin;
  const { searchParams } = request.nextUrl;
  const token = searchParams.get('token');
  const companyId = searchParams.get('companyId');
  const userId = searchParams.get('userId');
  const identifier = searchParams.get('id');
  if (
    !token ||
    token.length > 4096 ||
    !companyId ||
    !/^\d{1,16}$/.test(companyId) ||
    !userId ||
    !/^\d{1,16}$/.test(userId) ||
    !identifier ||
    !/^[\w-]{1,200}$/.test(identifier)
  ) {
    return new Response(t('reopen'), {
      status: 401,
      headers: NO_STORE
    });
  }

  try {
    await apiServer.post('/crm/pipedrive/dialer/verify', {
      token,
      companyId,
      userId
    });
  } catch (error) {
    const status =
      error &&
      typeof error === 'object' &&
      'status' in error &&
      error.status === 401
        ? 401
        : 503;
    return new Response(t('verificationFailed'), { status, headers: NO_STORE });
  }

  const nonce = randomBytes(18).toString('base64');
  return new Response(
    dialerPage(
      { api, companyId, userId, identifier, nonce, locale: await getLocale() },
      {
        title: t('title'),
        label: t('label'),
        connect: t('connect'),
        changeKey: t('changeKey'),
        opening: t('opening'),
        checking: t('checking'),
        badKey: t('badKey'),
        invalidKey: t('invalidKey'),
        endCall: t('endCall'),
        reopen: t('reopen')
      }
    ),
    {
      headers: {
        ...NO_STORE,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': [
          "default-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          'frame-ancestors https://*.pipedrive.com',
          `script-src 'nonce-${nonce}' https://cdn.jsdelivr.net`,
          `connect-src ${api} https://*.telnyx.com wss://*.telnyx.com`,
          "style-src 'unsafe-inline'",
          "img-src 'self' data:",
          'media-src blob:'
        ].join('; ')
      }
    }
  );
}

function dialerPage(
  settings: {
    api: string;
    companyId: string;
    userId: string;
    identifier: string;
    nonce: string;
    locale: string;
  },
  copy: Record<
    | 'title'
    | 'label'
    | 'connect'
    | 'changeKey'
    | 'opening'
    | 'checking'
    | 'badKey'
    | 'invalidKey'
    | 'endCall'
    | 'reopen',
    string
  >
) {
  const config = JSON.stringify({ ...settings, copy }).replace(/</g, '\\u003c');
  const html = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  return `<!doctype html>
<html lang="${html(settings.locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${html(copy.title)}</title>
  <style>
    :root { color-scheme: light dark; font: 15px system-ui; }
    body { margin: 0; padding: 16px; }
    h1 { font-size: 1.125rem; margin: 0 0 12px; }
    form { display: grid; gap: 8px; max-width: 32rem; }
    input, button { font: inherit; padding: 8px; }
    button { justify-self: start; }
    [hidden] { display: none !important; }
  </style>
  <script nonce="${settings.nonce}">history.replaceState(null, '', location.pathname);</script>
  <script defer src="https://cdn.jsdelivr.net/npm/@pipedrive/app-extensions-sdk@0.16.1/dist/index.umd.js" integrity="sha384-szRF+blsKwxw3jA53SBYux8hXYlQNwePRAYfR0PXjlIZ8l1XMjWL4/dfH36SDTbJ" crossorigin="anonymous"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/@ringee/dialer-sdk@0.1.2/dist/ringee.global.js" integrity="sha384-0z96JwcQVQN05/qOVcNzqERYq5n5EuCF5jHqOboUmAgtcU7nOBfDD9uKzh39V25s" crossorigin="anonymous"></script>
</head>
<body>
  <h1>${html(copy.title)}</h1>
  <form id="setup" hidden>
    <label for="key">${html(copy.label)}</label>
    <input id="key" name="key" type="password" placeholder="pk_live_…" autocomplete="off" required maxlength="16000">
    <button id="connect" type="submit">${html(copy.connect)}</button>
  </form>
  <p id="status" role="status" aria-live="polite">${html(copy.opening)}</p>
  <div id="dialer"></div>
  <button id="change-key" type="button" hidden>${html(copy.changeKey)}</button>
  <script nonce="${settings.nonce}">
    const settings = ${config};
    const form = document.getElementById('setup');
    const status = document.getElementById('status');
    const keyInput = document.getElementById('key');
    const connect = document.getElementById('connect');
    const changeKey = document.getElementById('change-key');
    const keyName = 'ringee-pipedrive-key:' + settings.companyId + ':' + settings.userId;
    let bar;
    let phone;
    function resetKey(message = '') {
      try { sessionStorage.removeItem(keyName); } catch {}
      const previous = bar;
      bar = undefined;
      if (previous) {
        previous.destroy();
        void previous.dialer.destroy().catch(() => {});
      }
      changeKey.hidden = true;
      connect.disabled = false;
      form.hidden = false;
      keyInput.value = '';
      keyInput.focus();
      status.textContent = message;
    }
    function mount(key) {
      connect.disabled = true;
      status.textContent = settings.copy.checking;
      const fail = () => resetKey(settings.copy.badKey);
      let validated = false;
      try {
        const mounted = Ringee.createBar({
          container: '#dialer', key, apiUrl: settings.api, locale: settings.locale.split('-')[0],
          onError: () => {
            if (bar === mounted && !validated) fail();
          }
        });
        bar = mounted;
        const unsubscribe = mounted.on('authStateChanged', ({ state }) => {
          if (state !== 'anonymous' && state !== 'authenticated') return;
          validated = true;
          unsubscribe();
          try { sessionStorage.setItem(keyName, key); } catch {}
          form.hidden = true;
          keyInput.value = '';
          status.textContent = '';
          changeKey.hidden = false;
        });
        if (phone) mounted.prefill(phone);
      } catch {
        fail();
      }
    }
    window.addEventListener('DOMContentLoaded', async () => {
      try {
        const sdk = await new AppExtensionsSDK({ identifier: settings.identifier }).initialize({ size: { height: 360 } });
        sdk.listen(AppExtensionsSDK.Event.VISIBILITY, ({ data }) => {
          const number = data?.context?.phoneNumber ?? data?.context?.phone;
          if (typeof number === 'string' && /^\\+?[0-9() .-]{6,32}$/.test(number)) {
            phone = number;
            bar?.prefill(phone);
          }
        });
        let cached;
        try { cached = sessionStorage.getItem(keyName); } catch {}
        if (cached) mount(cached);
        else { form.hidden = false; status.textContent = ''; }
      } catch {
        status.textContent = settings.copy.reopen;
      }
    });
    changeKey.addEventListener('click', () => {
      if (bar?.dialer.getActiveCall() || bar?.dialer.getState() === 'dialing') {
        status.textContent = settings.copy.endCall;
        return;
      }
      resetKey();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (connect.disabled) return;
      const key = keyInput.value.trim();
      if (!key.startsWith('pk_live_')) {
        status.textContent = settings.copy.invalidKey;
        return;
      }
      mount(key);
    });
  </script>
</body>
</html>`;
}
