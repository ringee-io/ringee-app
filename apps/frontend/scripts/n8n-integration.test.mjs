import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

function load(relative, overrides = {}, browser) {
  const file = new URL(relative, import.meta.url);
  const native = createRequire(file);
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true
    }
  }).outputText;
  const exports = {};
  new Function('require', 'exports', 'window', compiled)(
    (name) => (Object.hasOwn(overrides, name) ? overrides[name] : native(name)),
    exports,
    browser
  );
  return exports;
}

function linkFixture(search = '') {
  const captured = [];
  const effects = [];
  let state;
  const { N8nLink } = load(
    '../src/features/marketing/components/n8n-link.tsx',
    {
      react: {
        useState: (initial) => {
          state ??= initial;
          return [
            state,
            (next) => {
              state = next;
            }
          ];
        },
        useEffect: (effect) => effects.push(effect)
      },
      '@ringee/frontend-shared/lib/analytics/posthog': {
        captureClientEvent: (...args) => captured.push(args)
      },
      '@ringee/frontend-shared/lib/utils': {
        cn: (...values) => values.filter(Boolean).join(' ')
      },
      './marketing-link': { MarketingLink: () => null },
      '../site': {
        REQUEST_DEMO_URL: '/request-demo',
        SIGN_UP_URL: '/auth/sign-up'
      }
    },
    { location: { origin: 'https://www.ringee.io', search } }
  );
  return {
    captured,
    render: (props) => {
      N8nLink(props);
      effects.splice(0).forEach((effect) => effect());
      return N8nLink(props).props;
    }
  };
}

test('n8n account CTA preserves campaigns and referral without forwarding other query data', () => {
  const fixture = linkFixture(
    '?utm_source=agency&utm_medium=workflow&utm_campaign=voice&ref=partner&token=private&email=private%40example.test'
  );
  const link = fixture.render({
    href: '/request-demo',
    action: 'access_request',
    placement: 'hero',
    children: 'Get free access'
  });
  const destination = new URL(link.href, 'https://www.ringee.io');
  assert.equal(destination.pathname, '/request-demo');
  assert.equal(destination.searchParams.get('utm_source'), 'agency');
  assert.equal(destination.searchParams.get('utm_medium'), 'workflow');
  assert.equal(destination.searchParams.get('utm_campaign'), 'voice');
  assert.equal(destination.searchParams.get('ref'), 'partner');
  assert.equal(destination.searchParams.get('integration'), 'n8n');
  assert.equal(destination.searchParams.has('token'), false);
  assert.equal(destination.searchParams.has('email'), false);
  assert.equal(fixture.captured.length, 0);
  link.onClick();
  assert.deepEqual(fixture.captured, [
    [
      'integration_action_clicked',
      {
        integration: 'n8n',
        action: 'access_request',
        placement: 'hero'
      }
    ]
  ]);
});

test('agency inquiries use the existing account flow and bound campaign values', () => {
  const fixture = linkFixture(`?utm_content=${'a'.repeat(200)}`);
  const link = fixture.render({
    href: '/request-demo',
    action: 'agency_inquiry',
    placement: 'agencies',
    children: 'Talk to us'
  });
  const destination = new URL(link.href, 'https://www.ringee.io');
  assert.equal(destination.searchParams.get('interest'), 'agency');
  assert.equal(destination.searchParams.get('integration'), 'n8n');
  assert.equal(destination.searchParams.get('ref'), 'n8n');
  assert.equal(destination.searchParams.get('utm_content').length, 80);
});

test('registration keeps the signup flow and carries only campaign attribution', () => {
  const fixture = linkFixture(
    '?utm_source=n8n&utm_medium=community&utm_campaign=launch&utm_content=hero&utm_term=voice&ref=agency&email=private%40example.test&redirect_url=https%3A%2F%2Fexample.test&key=private'
  );
  const link = fixture.render({
    href: '/auth/sign-up',
    action: 'registration',
    placement: 'getting_started',
    children: 'Register for Ringee'
  });
  const destination = new URL(link.href, 'https://www.ringee.io');
  assert.equal(destination.pathname, '/auth/sign-up');
  assert.deepEqual(Object.fromEntries(destination.searchParams), {
    ref: 'agency',
    integration: 'n8n',
    utm_source: 'n8n',
    utm_medium: 'community',
    utm_campaign: 'launch',
    utm_content: 'hero',
    utm_term: 'voice'
  });
  link.onClick();
  assert.deepEqual(fixture.captured, [
    [
      'integration_action_clicked',
      {
        integration: 'n8n',
        action: 'registration',
        placement: 'getting_started'
      }
    ]
  ]);
});

test('documentation clicks preserve their destination and do not forward account query data', () => {
  const fixture = linkFixture('?ref=agency&token=private');
  const href = 'https://docs.n8n.io/integrations/community-nodes/';
  const link = fixture.render({
    href,
    action: 'documentation',
    placement: 'cloud_installation',
    external: true,
    children: 'Installation guide'
  });
  assert.equal(link.href, href);
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
  link.onClick();
  assert.deepEqual(fixture.captured, [
    [
      'integration_action_clicked',
      {
        integration: 'n8n',
        action: 'documentation',
        placement: 'cloud_installation'
      }
    ]
  ]);
});

test('template downloads retain the actual asset and emit only a bounded interaction', () => {
  const fixture = linkFixture('?token=private');
  const href = '/integrations/n8n/workflows/00-quick-start-first-ai-call.json';
  const link = fixture.render({
    href,
    download: 'first-call.json',
    action: 'template_download',
    templateId: '00-quick-start-first-ai-call',
    placement: 'template_card',
    children: 'Download'
  });
  assert.equal(link.href, href);
  assert.equal(link.download, 'first-call.json');
  link.onClick();
  assert.deepEqual(fixture.captured, [
    [
      'integration_action_clicked',
      {
        integration: 'n8n',
        action: 'template_download',
        placement: 'template_card',
        template_id: '00-quick-start-first-ai-call'
      }
    ]
  ]);
});

test('every advertised template is an inactive, importable JSON graph with no saved credentials', () => {
  const site = load('../src/features/marketing/site.ts');
  const { N8N_TEMPLATES } = load('../src/features/marketing/content/n8n.ts', {
    '../site': site
  });
  const files = new Set();
  for (const template of N8N_TEMPLATES) {
    assert.equal(files.has(template.file), false);
    files.add(template.file);
    const workflow = JSON.parse(
      fs.readFileSync(
        new URL(
          `../public/integrations/n8n/workflows/${template.file}`,
          import.meta.url
        ),
        'utf8'
      )
    );
    assert.equal(workflow.active, false, template.file);
    assert.ok(workflow.nodes.length > 0, template.file);
    const names = new Set(workflow.nodes.map((node) => node.name));
    for (const node of workflow.nodes) {
      assert.ok(
        !node.credentials || Object.keys(node.credentials).length === 0,
        template.file
      );
    }
    for (const [source, outputs] of Object.entries(workflow.connections)) {
      assert.ok(
        names.has(source),
        `${template.file}: missing source ${source}`
      );
      for (const branches of Object.values(outputs)) {
        for (const targets of branches) {
          for (const target of targets)
            assert.ok(
              names.has(target.node),
              `${template.file}: missing target ${target.node}`
            );
        }
      }
    }
  }
  assert.equal(files.size, 12);
});
