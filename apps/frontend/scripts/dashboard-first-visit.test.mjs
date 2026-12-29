import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

/** A module of the app, run with the imports and the window it is given. */
function load(file, imports, window) {
  const url = new URL(`../src/${file}`, import.meta.url);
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
  new Function('require', 'exports', 'window', js)(
    (name) => imports(name) ?? native(name),
    exports,
    window
  );
  return exports;
}

/** Every component stands for its own name in the rendered tree. */
const byName = new Proxy({}, { get: (_, key) => key === '__esModule' || key });

function find(node, type) {
  if (Array.isArray(node))
    return node.map((child) => find(child, type)).find(Boolean);
  if (!node?.props) return undefined;
  return node.type === type ? node.props : find(node.props.children, type);
}

/** The dashboard as the server renders it for a person, in this browser. */
async function visit(userId, browser) {
  const layout = load('app/dashboard/layout.tsx', (name) => {
    if (name === 'react/jsx-runtime') return undefined;
    if (name === '@clerk/nextjs/server')
      return { currentUser: async () => ({ id: userId, phoneNumbers: [] }) };
    if (name === 'next/headers')
      return {
        cookies: async () => ({
          get: (cookie) =>
            browser.has(cookie) ? { value: browser.get(cookie) } : undefined
        })
      };
    if (name === '@/features/auth/lib/phone-access.server')
      return { needsPhoneVerification: async () => false };
    return byName;
  });
  const page = await layout.default({ children: null });
  const sidebar = find(page, 'SidebarProvider');
  const quickCall = find(page, 'DialerShortcutView');
  return {
    sidebar,
    quickCall,
    open: { sidebar: sidebar.defaultOpen, quickCall: quickCall.defaultOpen }
  };
}

test('a first visit has the sidebar open and quick call closed, also where somebody else has been', async () => {
  const browser = new Map();
  const first = await visit('user_a', browser);
  assert.deepEqual(first.open, { sidebar: true, quickCall: false });

  browser.set(first.sidebar.cookieName, 'false');
  browser.set(first.quickCall.cookieName, 'true');
  assert.deepEqual((await visit('user_a', browser)).open, {
    sidebar: false,
    quickCall: true
  });
  assert.deepEqual((await visit('user_b', browser)).open, {
    sidebar: true,
    quickCall: false
  });
});

test('somebody new on the same tab does not get the quick call left open there', () => {
  const saved = new Map();
  const { useDialerStore } = load(
    'features/calls/store/dialer.store.ts',
    () => undefined,
    { cookieStore: { set: async (name, value) => saved.set(name, value) } }
  );
  const dialer = () => useDialerStore.getState();

  dialer().loadQuickDial('a', false);
  dialer().setQuickDial(true);
  dialer().loadQuickDial('a', false);
  assert.equal(dialer().quickDial, true, 'a new render keeps what is open');

  dialer().loadQuickDial('b', false);
  assert.equal(dialer().quickDial, false);
  dialer().setQuickDial(false);
  assert.deepEqual(Object.fromEntries(saved), { a: 'true', b: 'false' });
});
