// A product update links to a page of Ringee or to another site. The second one
// opens in its own tab: leaving the dashboard would end a live call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

/** A module of the app, run with the imports it is given. */
function load(file, imports = () => undefined) {
  const url = new URL(`../src/features/offers/${file}`, import.meta.url);
  const js = ts.transpileModule(fs.readFileSync(url, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true
    }
  }).outputText;
  const native = createRequire(url);
  const exports = {};
  new Function('require', 'exports', js)(
    (name) => imports(name) ?? native(name),
    exports
  );
  return exports;
}

const links = load('lib/sidebar-update-links.ts');

/** The card's link, as the browser receives it. */
function renderedLink(href) {
  const update = { id: 'update', title: 'New', action: { href } };
  // Every other component only shows what is inside it.
  const wrappers = new Proxy(
    {},
    { get: (_, key) => key !== '__esModule' && (({ children }) => children) }
  );
  const stubs = {
    'next/link': { __esModule: true, default: 'a' },
    'next-intl': { useTranslations: () => (key) => key },
    '@ringee/frontend-shared/components/ui/sidebar': {
      useSidebar: () => ({ state: 'expanded', isMobile: false })
    },
    '@ringee/frontend-shared/lib/utils': { cn: () => 'link' },
    '../api': { useOffersApi: () => ({}) },
    '../hooks/use-offers': {
      useOffers: () => ({ offers: [update], loading: false })
    },
    '../lib/sidebar-update-links': links
  };
  const { SidebarUpdates } = load(
    'components/sidebar-updates.tsx',
    (name) =>
      stubs[name] ??
      (/^(@ringee|@tabler|sonner)/.test(name) ? wrappers : undefined)
  );
  const native = createRequire(import.meta.url);
  const html = native('react-dom/server').renderToStaticMarkup(
    native('react').createElement(SidebarUpdates, { onNavigate() {} })
  );
  return html.match(/<a [^>]*>/)?.[0] ?? null;
}

test('an update links to a path of Ringee or to a full http(s) link', () => {
  for (const [value, href] of [
    ['/dashboard/activities', '/dashboard/activities'],
    [' /dashboard/call?tab=lists#top ', '/dashboard/call?tab=lists#top'],
    [
      'https://claude.ai/directory/ringee',
      'https://claude.ai/directory/ringee'
    ],
    [' HTTPS://Claude.ai/a?b=1#c ', 'https://claude.ai/a?b=1#c'],
    ['http://example.com', 'http://example.com/']
  ])
    assert.equal(links.sidebarUpdateHref(value), href, value);

  for (const value of [
    'claude.ai/directory/ringee',
    'dashboard/activities',
    '//claude.ai/directory/ringee',
    '/\\claude.ai',
    '/.//claude.ai',
    'https://',
    'https:claude.ai',
    'javascript:alert(1)//https://claude.ai',
    'data:text/html,https://claude.ai',
    'mailto:sales@ringee.io',
    '',
    null,
    { href: 'https://claude.ai' }
  ])
    assert.equal(links.sidebarUpdateHref(value), null, String(value));
});

test('another site opens in its own tab, a page of Ringee in this one', () => {
  assert.equal(
    renderedLink('https://claude.ai/directory/ringee'),
    '<a href="https://claude.ai/directory/ringee" target="_blank" rel="noopener noreferrer" class="link">'
  );
  assert.equal(
    renderedLink('/dashboard/activities'),
    '<a href="/dashboard/activities" class="link">'
  );
  assert.equal(renderedLink('javascript:alert(1)'), null);
});
