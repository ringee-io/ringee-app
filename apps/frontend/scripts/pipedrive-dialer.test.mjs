import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

function load(relative, overrides = {}) {
  const file = new URL(relative, import.meta.url);
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    }
  }).outputText;
  const exports = {};
  new Function('require', 'exports', compiled)(
    (name) =>
      Object.hasOwn(overrides, name)
        ? overrides[name]
        : createRequire(file)(name),
    exports
  );
  return exports;
}

test('the embedded dialer keeps the language of its visitor', async () => {
  const { default: middleware } = load('../src/middleware.ts', {
    '@clerk/nextjs/server': {
      clerkMiddleware: (handler) => handler,
      createRouteMatcher: () => () => false
    },
    'next/server': {
      NextResponse: { next: ({ request }) => request.headers }
    },
    './features/marketing/landing-v2/paths': load(
      '../src/features/marketing/landing-v2/paths.ts',
      { '../site': { REQUEST_DEMO_URL: '/request-demo' } }
    )
  });
  const forcedLocale = async (pathname) =>
    (
      await middleware(null, {
        nextUrl: { pathname },
        headers: new Headers({ 'x-ringee-locale': 'fr' })
      })
    ).get('x-ringee-locale');

  assert.equal(await forcedLocale('/integrations/pipedrive/dialer'), null);
  assert.equal(await forcedLocale('/request-demo'), null);
  assert.equal(await forcedLocale('/integrations/hubspot'), 'en');
  assert.equal(await forcedLocale('/integrations/pipedrive/install'), 'en');
  assert.equal(await forcedLocale('/es/pricing'), 'es');
});

test('without a public API address the dialer does not reach production', async (t) => {
  const saved = process.env.NEXT_PUBLIC_API_URL;
  delete process.env.NEXT_PUBLIC_API_URL;
  t.after(() => {
    if (saved !== undefined) process.env.NEXT_PUBLIC_API_URL = saved;
  });
  const { GET } = load(
    '../src/app/(marketing)/integrations/pipedrive/dialer/route.ts',
    {
      '@ringee/frontend-shared/lib/api.server': {
        apiServer: { post: async () => undefined }
      },
      'next-intl/server': {
        getLocale: async () => 'en',
        getTranslations: async () => (key) => key
      }
    }
  );
  const response = await GET({
    nextUrl: new URL(
      'https://self-hosted.test/integrations/pipedrive/dialer?token=t&companyId=1&userId=2&id=frame'
    )
  });
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get('content-security-policy'),
    /connect-src http:\/\/localhost:3000 /
  );
  assert.doesNotMatch(await response.text(), /api\.ringee\.io/);
});
