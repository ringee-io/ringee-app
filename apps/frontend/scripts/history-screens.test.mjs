import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

// History ranges are days of the viewer's own calendar. Chile moves its clocks
// from 00:00 to 01:00 on Sunday 6 September 2026: a midnight that never
// happens.
process.env.TZ = 'America/Santiago';

/** A module of the app, run with the imports it is given. */
function load(file, imports = {}) {
  const js = ts.transpileModule(
    fs.readFileSync(new URL(file, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022
      }
    }
  ).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)(
    (name) => imports[name] ?? {},
    module,
    module.exports
  );
  return module.exports;
}

/** Just enough React to run a hook render by render, effects after each. */
function hookRunner() {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const same = (a, b) =>
    !!a &&
    !!b &&
    a.length === b.length &&
    a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots))
        slots[i] = {
          value: typeof initial === 'function' ? initial() : initial
        };
      const slot = slots[i];
      return [
        slot.value,
        (next) => {
          slot.value = typeof next === 'function' ? next(slot.value) : next;
        }
      ];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useCallback(fn, deps) {
      const i = cursor++;
      if (!(i in slots) || !same(slots[i].deps, deps)) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(run, deps) {
      const i = cursor++;
      if (i in slots && same(slots[i].deps, deps)) return;
      slots[i] = { deps };
      effects.push(run);
    }
  };
  const render = (hook, ...args) => {
    cursor = 0;
    const value = hook(...args);
    while (effects.length) effects.shift()();
    return value;
  };
  return { react, render };
}

test('a range ends on the last instant of its last day, across a midnight DST jump', () => {
  const { rangeInstants } = load('../src/components/history/history-dates.ts');
  assert.deepEqual(rangeInstants({ from: '2026-09-05', to: '2026-09-05' }), {
    dateFrom: '2026-09-05T04:00:00.000Z',
    dateTo: '2026-09-06T03:59:59.999Z'
  });
  // The day that starts at 01:00 still ends at its own midnight.
  assert.deepEqual(rangeInstants({ from: '2026-09-06', to: '2026-09-06' }), {
    dateFrom: '2026-09-06T04:00:00.000Z',
    dateTo: '2026-09-07T02:59:59.999Z'
  });
  assert.deepEqual(rangeInstants({ from: '2026-12-01', to: '2026-12-03' }), {
    dateFrom: '2026-12-01T03:00:00.000Z',
    dateTo: '2026-12-04T02:59:59.999Z'
  });
});

test('a new page reads as loading until its own answer, never as the last page', async () => {
  const { react, render } = hookRunner();
  const requests = [];
  const api = {
    get: (path) => new Promise((resolve) => requests.push({ path, resolve }))
  };
  const { useHistoryPage } = load(
    '../src/components/history/use-history-data.ts',
    {
      react,
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api }
    }
  );
  const totalOf = (page) => page.total;
  const page = (n) => ({
    enabled: true,
    listPath: `/telephony/calls?page=${n}`,
    summaryPath: '/telephony/calls/summary',
    totalOf
  });
  const answer = async (id) => {
    for (const request of requests.splice(0))
      request.resolve(
        request.path.includes('summary')
          ? { total: 6 }
          : { data: [{ id }], total: 6 }
      );
    await new Promise(setImmediate);
  };

  render(useHistoryPage, page(1));
  await answer('first-page-row');
  assert.equal(render(useHistoryPage, page(1)).phase, 'ready');

  // The render that asks for page 2 — what a drawer walking past the last
  // row reads — must not take page 1's rows for it.
  assert.equal(render(useHistoryPage, page(2)).phase, 'loading');
  await answer('second-page-row');
  const second = render(useHistoryPage, page(2));
  assert.equal(second.phase, 'ready');
  assert.deepEqual(
    second.rows.map((row) => row.id),
    ['second-page-row']
  );
});
