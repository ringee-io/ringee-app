// What the browser reports to PostHog across page loads: the real modules,
// over a stand-in SDK that keeps its store between loads as a browser does.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..'
);
const analytics = 'packages/frontend-shared/src/lib/analytics/';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CONTACT = '6f1c2d3e-4a5b-4c6d-8e7f-901234567890';
const ACME = { key: 'organization:acme', type: 'organization' };
const OWN = { key: `personal:${USER}`, type: 'personal' };

function load(relative, imports, globals = {}) {
  const js = ts.transpileModule(
    fs.readFileSync(path.resolve(root, relative), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX
      }
    }
  ).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', ...Object.keys(globals), js)(
    (name) => {
      assert.ok(Object.hasOwn(imports, name), `unexpected import: ${name}`);
      return imports[name];
    },
    module,
    module.exports,
    ...Object.values(globals)
  );
  return module.exports;
}

const pages = load(`${analytics}pages.ts`, {});

/** A browser: what PostHog stored, what it sent, and the page on screen. */
function browser() {
  const store = {};
  const sent = [];
  let ids = 0;
  const nextId = (kind) => `${kind}-${(ids += 1)}`;

  /** The SDK as one page load finds it: its memory is the stored state. */
  function sdk(window) {
    let config;
    store.distinctId ??= nextId('visitor');
    const posthog = {
      init: (_key, options) => {
        config = options;
      },
      register: () => {},
      get_property: (name) =>
        name === '$user_state' ? store.userState : undefined,
      get_distinct_id: () => store.distinctId,
      getGroups: () => store.groups ?? {},
      identify: (id) => {
        const anonymous = store.userState !== 'identified';
        const previous = store.distinctId;
        store.distinctId = id;
        store.userState = 'identified';
        if (anonymous) {
          posthog.capture('$identify', { $anon_distinct_id: previous });
        }
      },
      group: (type, key) => {
        store.groups = { ...store.groups, [type]: key };
        posthog.capture('$groupidentify', { $group_key: key });
      },
      setInternalOrTestUser: () => {
        posthog.capture('$set', {
          $set: { $internal_or_test_user: true }
        });
      },
      reset: () => {
        for (const key of Object.keys(store)) delete store[key];
        store.distinctId = nextId('visitor');
      },
      captureException: (error, properties) =>
        posthog.capture('$exception', { ...properties, $exception_list: [] }),
      capture: (event, properties, options) => {
        store.session ??= {
          id: nextId('session'),
          url: window.location.href,
          pathname: window.location.pathname
        };
        const result = config.before_send({
          event,
          uuid: nextId('event'),
          properties: {
            $current_url: window.location.href,
            $pathname: window.location.pathname,
            $session_entry_url: store.session.url,
            $session_entry_pathname: store.session.pathname,
            $session_entry_referrer: '$direct',
            ...(store.groups && { $groups: store.groups }),
            ...properties
          },
          $set_once: { $initial_current_url: store.session.url }
        });
        if (!result) return;
        sent.push({
          ...result,
          distinctId: store.distinctId,
          session: store.session.id,
          options
        });
      }
    };
    return posthog;
  }

  /** Loads `url`: a new page, on the state the browser kept. */
  function open(url) {
    const listeners = [];
    const window = {
      location: new URL(url, 'https://www.example.test'),
      addEventListener: (type, run) =>
        listeners.push((event) => event === type && run())
    };
    const client = load(
      `${analytics}posthog.ts`,
      {
        'posthog-js': { __esModule: true, default: sdk(window) },
        './events': load(`${analytics}events.ts`, {}),
        './pages': pages,
        './sanitize': load(`${analytics}sanitize.ts`, {}, { window })
      },
      { window, process: { env: { NEXT_PUBLIC_POSTHOG_KEY: 'phc_test' } } }
    );
    const view = (at = new Date()) =>
      client.capturePageview({ url: window.location.href, at });
    return {
      client,
      view,
      goTo: (next) => {
        window.location = new URL(next, window.location);
        view();
      },
      moveTo: (next) => {
        window.location = new URL(next, window.location);
      },
      close: () => listeners.forEach((run) => run('pagehide'))
    };
  }

  const named = (event) => sent.filter((item) => item.event === event);
  return { open, store, sent, named };
}

const signedIn = (page, distinctId = USER, workspace = ACME, rest = {}) =>
  page.client.applyAnalyticsIdentity({ distinctId, workspace, ...rest });

test('reloading the dashboard is one visit of one person', () => {
  const { open, sent, named } = browser();
  const landing = open('/pricing?utm_source=newsletter');
  landing.view();
  const visitor = sent[0].distinctId;

  for (let load = 0; load < 4; load += 1) {
    const page = open('/dashboard/call');
    page.view();
    page.client.awaitAnalyticsIdentity();
    signedIn(page);
    page.goTo('/dashboard/lists');
  }
  // Outside the dashboard they are still themselves, in no workspace.
  open('/pricing').view();

  assert.equal(new Set(sent.map(({ session }) => session)).size, 1);
  assert.deepEqual(
    named('$identify').map(({ properties }) => properties.$anon_distinct_id),
    [visitor]
  );
  assert.equal(named('$groupidentify').length, 1);
  const views = named('$pageview').slice(1);
  assert.ok(views.every(({ distinctId }) => distinctId === USER));
  const inDashboard = views.slice(0, -1);
  assert.equal(inDashboard.length, 8);
  for (const { properties } of inDashboard) {
    assert.equal(properties.workspace_key, ACME.key);
    assert.deepEqual(properties.$groups, { workspace: ACME.key });
  }
  assert.equal(views.at(-1).properties.workspace_key, undefined);
  assert.equal(views.at(-1).properties.$groups, undefined);
});

test('what a dashboard page captures waits for its workspace and keeps its time', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { open, sent, named } = browser();
  const page = open('/dashboard/call');
  page.view();
  t.mock.timers.tick(400);
  page.client.captureClientEvent('test_call_modal_shown', {
    trigger: 'automatic',
    contact: 'Valeria'
  });
  t.mock.timers.tick(900);
  assert.equal(sent.length, 0);

  signedIn(page);
  const shown = named('test_call_modal_shown')[0];
  assert.deepEqual(
    [named('$pageview')[0], shown].map(({ options }) => +options.timestamp),
    [1_000_000, 1_000_400]
  );
  assert.equal(shown.distinctId, USER);
  assert.equal(shown.properties.workspace_type, 'organization');
  assert.equal(shown.properties.contact, undefined);
  // From then on nothing waits.
  page.client.captureClientEvent('credit_topup_opened', {});
  assert.equal(named('credit_topup_opened')[0].options, undefined);
  t.mock.timers.tick(60_000);
  assert.equal(named('$pageview').length, 1);
});

test('nothing is lost when the workspace never arrives or the page closes first', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { open, named } = browser();
  const unanswered = open('/dashboard/call');
  unanswered.view();
  t.mock.timers.tick(9_999);
  assert.equal(named('$pageview').length, 0);
  t.mock.timers.tick(1);
  assert.equal(named('$pageview').length, 1);
  assert.equal(named('$pageview')[0].properties.workspace_key, undefined);

  const closed = open('/dashboard/call');
  closed.view();
  closed.close();
  assert.equal(named('$pageview')[1].options.transport, 'sendBeacon');
  t.mock.timers.tick(60_000);
  assert.equal(named('$pageview').length, 2);
});

test('an event carries the workspace on screen, whatever PostHog had stored', () => {
  const { open, store, named } = browser();
  const page = open('/dashboard/call');
  signedIn(page);
  // Another tab of this browser moved on to another workspace.
  store.groups = { workspace: 'organization:other-tab' };
  page.goTo('/dashboard/lists');
  assert.deepEqual(named('$pageview')[0].properties.$groups, {
    workspace: ACME.key
  });

  page.client.awaitAnalyticsIdentity();
  page.goTo('/dashboard/overview');
  assert.equal(named('$pageview').length, 1);
  signedIn(page, USER, OWN);
  assert.equal(named('$pageview')[1].properties.workspace_key, OWN.key);

  // Leaving the dashboard leaves the workspace, not the person.
  page.client.clearAnalyticsWorkspace();
  page.goTo('/pricing');
  assert.equal(named('$pageview')[2].distinctId, USER);
  assert.equal(named('$pageview')[2].properties.$groups, undefined);
});

test('a person ends when they sign out or somebody else signs in', () => {
  const { open, store, named } = browser();
  const page = open('/dashboard/call');
  signedIn(page);
  page.view();

  const signIn = open('/auth/sign-in');
  signIn.client.clearAnalyticsIdentity();
  signIn.view();
  const [inside, outside] = named('$pageview');
  assert.notEqual(outside.distinctId, inside.distinctId);
  assert.notEqual(outside.session, inside.session);
  // A visitor stays the same one, however often nobody is signed in.
  signIn.client.clearAnalyticsIdentity();
  signIn.view();
  assert.equal(named('$pageview')[2].session, outside.session);

  // The next one signs in over the stored state of the one before.
  signedIn(open('/dashboard/call'));
  const before = store.session?.id;
  const next = open('/dashboard/call');
  next.view();
  signedIn(next, OTHER, { key: `personal:${OTHER}`, type: 'personal' });
  const last = named('$pageview').at(-1);
  assert.equal(last.distinctId, OTHER);
  assert.notEqual(last.session, before);
  assert.notEqual(named('$identify').at(-1).properties.$anon_distinct_id, USER);
});

test('a request names the visitor, and never somebody already identified', () => {
  const { open, store } = browser();
  const page = open('/request-demo');
  assert.equal(page.client.analyticsVisitorId(), store.distinctId);
  signedIn(page);
  assert.equal(page.client.analyticsVisitorId(), undefined);
});

test("only Ringee's staff is marked as internal", () => {
  const { open, named } = browser();
  signedIn(open('/dashboard/call'));
  assert.equal(named('$set').length, 0);
  signedIn(open('/dashboard/call'), USER, ACME, { internal: true });
  assert.deepEqual(named('$set')[0].properties.$set, {
    $internal_or_test_user: true
  });
});

test('no address leaves with an id, a phone number or a token in it', () => {
  const { open, sent } = browser();
  const page = open(
    `/dashboard/contact/${CONTACT}?phoneNumber=%2B17865550193&token=s3cret&utm_source=ads#settings/billing`
  );
  page.view();
  signedIn(page);
  page.client.captureClientException(new Error('failed'), {
    component: 'Test',
    operation: 'test',
    journeyStep: 'test'
  });
  assert.deepEqual(
    sent.map(({ event }) => event),
    ['$identify', '$groupidentify', '$pageview', '$exception']
  );
  assert.doesNotMatch(
    JSON.stringify(sent),
    /6f1c2d3e|7865550193|s3cret|settings/
  );
  const view = sent[2];
  const clean = 'https://www.example.test/dashboard/contact/:id?utm_source=ads';
  assert.equal(view.properties.$current_url, clean);
  assert.equal(view.properties.$pathname, '/dashboard/contact/:id');
  assert.equal(view.properties.$session_entry_url, clean);
  assert.equal(
    view.properties.$session_entry_pathname,
    '/dashboard/contact/:id'
  );
  assert.equal(view.properties.$session_entry_referrer, '$direct');
  assert.equal(view.$set_once.$initial_current_url, clean);
});

test('shared calls and staff tools are not measured', () => {
  for (const page of [
    '/c/some-token',
    '/backoffice',
    '/backoffice/accounts',
    '/infra',
    '/zz-preview'
  ]) {
    assert.equal(pages.isMeasuredPage(page), false, page);
    const { open, sent } = browser();
    open(page).view();
    assert.equal(sent.length, 0, page);
  }
  for (const page of ['/', '/compare', '/contact', '/dashboard/call']) {
    assert.equal(pages.isMeasuredPage(page), true, page);
  }
});

/** `PostHogPageviews`, with the SDK's module arriving when `loaded` is called. */
function pageviews(url) {
  const captured = [];
  const window = { location: new URL(url, 'https://www.example.test') };
  let arrive;
  const sdk = new Promise((resolve) => {
    arrive = () =>
      resolve({ capturePageview: (view) => captured.push(view.url) });
  });
  let cleanup;
  const { PostHogPageviews } = load(
    'apps/frontend/src/components/analytics/posthog-pageviews.tsx',
    {
      react: {
        useEffect: (run) => {
          cleanup?.();
          cleanup = run();
        }
      },
      'next/navigation': { usePathname: () => window.location.pathname },
      '@/features/marketing/attribution': { marketingAttribution: () => {} },
      '@ringee/frontend-shared/lib/analytics/pages': pages,
      // `import()` compiles to a promise of what `require` returns.
      '@ringee/frontend-shared/lib/analytics/posthog': sdk
    },
    { window, process: { env: { NEXT_PUBLIC_POSTHOG_KEY: 'phc_test' } } }
  );
  return {
    captured,
    render: PostHogPageviews,
    goTo: (next) => {
      window.location = new URL(next, window.location);
      PostHogPageviews();
    },
    loaded: async () => {
      arrive();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
}

test('the page a visitor landed on counts even if they left before the SDK loaded', async () => {
  const fixture = pageviews('/?utm_source=ads');
  fixture.render();
  fixture.goTo('/request-demo');
  await fixture.loaded();
  assert.deepEqual(fixture.captured, [
    'https://www.example.test/?utm_source=ads',
    'https://www.example.test/request-demo'
  ]);
});

test('Strict Mode running the effect twice is one view', async () => {
  const fixture = pageviews('/pricing');
  fixture.render();
  fixture.render();
  await fixture.loaded();
  assert.deepEqual(fixture.captured, ['https://www.example.test/pricing']);
});

test('staff tools do not even load the SDK', async () => {
  const fixture = pageviews('/backoffice/accounts');
  fixture.render();
  await fixture.loaded();
  assert.deepEqual(fixture.captured, []);
});
