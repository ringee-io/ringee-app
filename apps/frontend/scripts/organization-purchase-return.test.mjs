// Runs the real hooks and store of the way back from buying an organization,
// with a deterministic React, API and clock.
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
const shared = 'packages/frontend-shared/src/';
const BOUGHT =
  'payment=success&purchase=organization&session_id=cs_1&msg=Organization%20added';

function load(relative, imports) {
  const js = ts.transpileModule(
    fs.readFileSync(path.resolve(root, relative), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022
      }
    }
  ).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)(
    (name) => {
      assert.ok(Object.hasOwn(imports, name), `unexpected import: ${name}`);
      return imports[name];
    },
    module,
    module.exports
  );
  return module.exports;
}

/** Just enough React: renders again until no state is left to apply. */
function reactRunner() {
  const slots = [];
  const effects = [];
  let cursor = 0;
  let dirty = false;
  const same = (a, b) =>
    !!a && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState(initial) {
      const slot = (slots[cursor++] ??= { value: initial });
      return [
        slot.value,
        (next) => {
          dirty ||= !Object.is(next, slot.value);
          slot.value = next;
        }
      ];
    },
    useCallback(fn, deps) {
      const i = cursor++;
      if (!same(slots[i]?.deps, deps)) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(run, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (same(previous?.deps, deps)) return;
      const slot = (slots[i] = { deps });
      effects.push(() => {
        previous?.cleanup?.();
        slot.cleanup = run();
      });
    }
  };
  const render = (hook) => {
    let value;
    do {
      dirty = false;
      cursor = 0;
      value = hook();
      while (effects.length) effects.shift()();
    } while (dirty);
    return value;
  };
  return { react, render };
}

/** The browser's globals, for as long as the test runs. */
function browser(t, globals) {
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
}

/** The dashboard at `url`, with an API that answers `answers` in order. */
function dashboard(t, url, answers = [], storage = new Map()) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let location = new URL(url, 'https://app.example.com');
  browser(t, {
    window: {
      get location() {
        return location;
      },
      history: {
        replaceState: (_state, _title, next) => {
          location = new URL(next, location);
        }
      }
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    }
  });

  const requests = [];
  const celebrations = [];
  const api = {
    get: async (endpoint) => {
      requests.push(endpoint);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error) throw answer;
      return { hasAvailable: answer };
    }
  };
  const { react, render } = reactRunner();
  const creation = load(shared + 'hooks/use-organization-creation.ts', {
    zustand: {
      create: () => (init) => {
        let state;
        const store = (selector) => selector(state);
        store.getState = () => state;
        state = init((next) => {
          state = { ...state, ...next };
        });
        return store;
      }
    }
  });
  const { useOrganizationPurchaseReturn } = load(
    'apps/frontend/src/features/organizations/hooks/use-organization-purchase-return.ts',
    {
      react,
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api },
      '@ringee/frontend-shared/hooks/use-organization-creation': creation,
      '@ringee/frontend-shared/lib/celebrate-payment': {
        celebratePayment: (...args) => celebrations.push(args)
      }
    }
  );
  const store = creation.useOrganizationCreationStore;
  let view;
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      view = render(() =>
        useOrganizationPurchaseReturn({ title: 'Paid', description: 'Plan' })
      );
      await new Promise(setImmediate);
    }
  };
  return {
    settle,
    /** The next question to the API, two seconds after the last answer. */
    wait: async () => {
      t.mock.timers.tick(2_000);
      await settle();
    },
    requests,
    celebrations,
    store,
    url: () => location.pathname + location.search + location.hash,
    view: () => view
  };
}

test('back from paying, it celebrates and opens the form', async (t) => {
  const page = dashboard(
    t,
    `/dashboard/overview?${BOUGHT}&range=7d#settings/general`,
    [true]
  );
  await page.settle();
  assert.deepEqual(page.celebrations, [['Paid', 'Plan']]);
  assert.equal(page.store.getState().dialogOpen, true);
  assert.equal(page.view().awaiting, null);
  assert.equal(page.url(), '/dashboard/overview?range=7d#settings/general');
  await page.wait();
  assert.equal(page.requests.length, 1);
});

for (const query of ['', '?payment=cancel', '?payment=success&amount=5']) {
  test(`"${query}" is not an organization being bought`, async (t) => {
    const page = dashboard(t, `/dashboard/overview${query}`, [true]);
    await page.settle();
    assert.deepEqual(page.celebrations, []);
    assert.deepEqual(page.requests, []);
    assert.equal(page.store.getState().dialogOpen, false);
    assert.equal(page.url(), `/dashboard/overview${query}`);
  });
}

test('the form waits for a plan that has not arrived, and for an API that cannot tell', async (t) => {
  const page = dashboard(t, `/dashboard/overview?${BOUGHT}`, [
    false,
    new Error('503'),
    true
  ]);
  await page.settle();
  assert.equal(page.celebrations.length, 1);
  assert.equal(page.store.getState().dialogOpen, true);
  assert.equal(page.view().awaiting, 'confirming');
  await page.wait();
  assert.equal(page.view().awaiting, 'confirming');
  await page.wait();
  assert.equal(page.view().awaiting, null);
  // The workspace switcher reads the same store: it stops selling the plan.
  assert.equal(page.store.getState().hasPlan, true);
  assert.equal(page.celebrations.length, 1);
});

test('closed while it waits, it does not open again when the plan arrives', async (t) => {
  const page = dashboard(t, `/dashboard/overview?${BOUGHT}`, [false, true]);
  await page.settle();
  page.store.getState().closeDialog();
  await page.wait();
  assert.equal(page.store.getState().hasPlan, true);
  assert.equal(page.store.getState().dialogOpen, false);
});

test('it stops asking after half a minute, and asks again when told to', async (t) => {
  const answers = [false];
  const page = dashboard(t, `/dashboard/overview?${BOUGHT}`, answers);
  await page.settle();
  for (let i = 0; i < 20; i++) await page.wait();
  assert.equal(page.view().awaiting, 'delayed');
  assert.equal(page.requests.length, 15);

  answers[0] = true;
  page.view().retry();
  await page.settle();
  assert.equal(page.view().awaiting, null);
  assert.equal(page.requests.length, 16);
});

test('a purchase is celebrated once, however often its URL is opened', async (t) => {
  const storage = new Map();
  const url = `/dashboard/overview?${BOUGHT}`;
  await dashboard(t, url, [true], storage).settle();

  const openAgain = async () => {
    t.mock.timers.reset();
    const again = dashboard(t, url, [false], storage);
    await again.settle();
    assert.deepEqual(again.celebrations, []);
    assert.deepEqual(again.requests, []);
    assert.equal(again.store.getState().dialogOpen, false);
    assert.equal(again.url(), '/dashboard/overview');
  };
  await openAgain();

  t.mock.timers.reset();
  const next = dashboard(t, url.replace('cs_1', 'cs_2'), [true], storage);
  await next.settle();
  assert.equal(next.celebrations.length, 1);

  // Another purchase does not make the first one new again.
  await openAgain();
});

test('the credit congratulations leave this purchase alone', (t) => {
  browser(t, { window: { location: { pathname: '/dashboard/overview' } } });
  const celebrations = [];
  const purchases = [];
  const visit = (query) => {
    const { react, render } = reactRunner();
    const { useCongrats } = load(shared + 'hooks/use.congrats.tsx', {
      react,
      'next/navigation': {
        useSearchParams: () => new URLSearchParams(query),
        useRouter: () => ({ replace: () => {} }),
        usePathname: () => '/dashboard/overview'
      },
      '../lib/celebrate-payment': {
        celebratePayment: (...args) => celebrations.push(args)
      },
      './use.analytics': {
        useAnalytics: () => ({
          trackCreditPurchase: (amount) => purchases.push(amount),
          trackNumberPurchase: () => {}
        })
      }
    });
    render(useCongrats);
  };
  visit(BOUGHT);
  assert.deepEqual([celebrations, purchases], [[], []]);
  visit('payment=success&msg=Added&amount=5');
  assert.deepEqual(celebrations, [['Payment Successful 🎉', 'Added']]);
  assert.deepEqual(purchases, [5]);
});
