import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const LIVE = ['attio', 'odoo_14_18', 'odoo_19_plus', 'hubspot'];

const native = createRequire(import.meta.url);
const React = native('react');
const { renderToStaticMarkup } = native('react-dom/server');

function load(relative, overrides = {}) {
  const file = new URL(relative, import.meta.url);
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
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

const crm = load('../src/features/integrations/types/crm.ts');

async function connectable(get) {
  let result;
  let effect;
  const { useConnectableCrms } = load(
    '../src/features/integrations/hooks/use-crm-connections.ts',
    {
      react: {
        useState: (initial) => [initial, (next) => (result = next)],
        useEffect: (run) => (effect = run),
        useCallback: (fn) => fn
      },
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => ({ get }) },
      '../types/crm': crm
    }
  );
  assert.equal(useConnectableCrms(), null);
  effect();
  await new Promise(setImmediate);
  return result;
}

test('the API decides which CRMs are open', async () => {
  const opened = [...LIVE, 'kommo'];
  assert.deepEqual(
    await connectable(async (url) => {
      assert.equal(url, '/crm/providers');
      return { connectable: opened };
    }),
    opened
  );
});

test('an API that cannot say leaves only the CRMs that were already live', async () => {
  const fallback = await connectable(async () => {
    throw new Error('Cannot GET /api/crm/providers');
  });
  assert.deepEqual([...fallback].sort(), [...LIVE].sort());
});

test('the catalog lists open CRMs first and offers no connection to the rest', () => {
  const connect = (name) => (props) =>
    React.createElement('b', { 'data-connect': props.provider ?? name });
  const passthrough = ({ children }) =>
    React.createElement(React.Fragment, null, children);
  const ui = new Proxy({}, { get: () => passthrough });
  const { ProviderCatalog } = load(
    '../src/features/integrations/components/provider-catalog.tsx',
    {
      '@ringee/frontend-shared/components/ui/badge': { Badge: 'em' },
      '@ringee/frontend-shared/components/ui/button': {
        Button: ({ disabled, children }) =>
          React.createElement('button', { disabled }, children)
      },
      '@ringee/frontend-shared/components/ui/dialog': ui,
      '@ringee/frontend-shared/components/ui/radio-group': ui,
      '@ringee/frontend-shared/components/ui/label': ui,
      '@ringee/frontend-shared/lib/utils': {
        cn: (...values) => values.filter(Boolean).join(' ')
      },
      '@clerk/nextjs': { useOrganization: () => ({ organization: null }) },
      'next/image': { __esModule: true, default: () => null },
      '../types/crm': crm,
      './odoo-connect-dialog': { OdooConnectDialog: connect('odoo') },
      './crm-connect-dialog': {
        CrmConnectDialog: connect('settings'),
        needsCrmConnectionSettings: (provider) =>
          ['nocrm', 'activecampaign', 'monday', 'bitrix24'].includes(provider)
      }
    }
  );
  const markup = renderToStaticMarkup(
    React.createElement(ProviderCatalog, {
      connectable: [...LIVE, 'kommo'],
      connectedProviders: [],
      onConnect: () => {}
    })
  );
  const cards = markup.split('<h4').slice(1);
  const names = cards.map((card) => card.match(/>([^<]+)<\/h4>/)[1]);
  assert.equal(names.length, Object.keys(crm.PROVIDER_META).length);
  assert.deepEqual(names.slice(0, 5), [
    'HubSpot',
    'Kommo',
    'Attio',
    'Odoo 14–18',
    'Odoo 19+'
  ]);
  cards.forEach((card, index) => {
    const soon = index >= 5;
    assert.equal(card.includes('Soon</em>'), soon, names[index]);
    assert.equal(card.includes('disabled'), soon, names[index]);
    assert.equal(
      card.includes('data-connect') || card.includes('Connect '),
      !soon,
      names[index]
    );
  });
});
