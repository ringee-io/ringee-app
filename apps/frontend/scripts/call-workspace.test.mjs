import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const native = createRequire(import.meta.url);
const copy = JSON.parse(
  fs.readFileSync(
    new URL('../src/i18n/locales/en/calls.json', import.meta.url),
    'utf8'
  )
).workspace;
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const sameDeps = (a, b) =>
  a &&
  b &&
  a.length === b.length &&
  a.every((value, i) => Object.is(value, b[i]));

/** Run the real component/hook with controlled async responses and React hooks. */
function harness(file, exported, overrides) {
  const states = [];
  const effects = [];
  let cursor = 0;
  let dirty = true;
  let args = [];
  let value;
  const hooks = {
    useState(initial) {
      const index = cursor++;
      states[index] ??= {
        value: typeof initial === 'function' ? initial() : initial
      };
      return [
        states[index].value,
        (next) => {
          const result =
            typeof next === 'function' ? next(states[index].value) : next;
          if (!Object.is(result, states[index].value)) dirty = true;
          states[index].value = result;
        }
      ];
    },
    useRef(initial) {
      const index = cursor++;
      states[index] ??= { current: initial };
      return states[index];
    },
    useMemo(fn, deps) {
      const index = cursor++;
      if (!sameDeps(states[index]?.deps, deps))
        states[index] = { deps, value: fn() };
      return states[index].value;
    },
    useCallback(fn, deps) {
      return hooks.useMemo(() => fn, deps);
    },
    useEffect(run, deps) {
      const index = cursor++;
      if (sameDeps(states[index]?.deps, deps)) return;
      const previous = states[index];
      states[index] = { deps };
      effects.push(() => {
        previous?.cleanup?.();
        states[index].cleanup = run();
      });
    }
  };
  const js = ts.transpileModule(
    fs.readFileSync(new URL(file, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX
      }
    }
  ).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)(
    (name) => {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return native(name);
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name === '@ringee/frontend-shared/lib/utils')
        return { cn: (...values) => values.filter(Boolean).join(' ') };
      return new Proxy({}, { get: (_target, key) => String(key) });
    },
    module,
    module.exports
  );
  const render = (...next) => {
    if (next.length) args = next;
    cursor = 0;
    dirty = false;
    value = module.exports[exported](...args);
    while (effects.length) effects.shift()();
    return value;
  };
  return {
    render,
    async settle() {
      for (let i = 0; i < 12; i++) {
        await Promise.resolve();
        if (dirty) render();
      }
      return value;
    }
  };
}

function nodes(tree, predicate) {
  if (Array.isArray(tree))
    return tree.flatMap((item) => nodes(item, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...nodes(tree.props?.children, predicate)
  ];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (tree && typeof tree === 'object') return text(tree.props?.children);
  return typeof tree === 'string' ? tree : '';
}
function button(tree, label) {
  const found = nodes(
    tree,
    (node) => ['button', 'Button'].includes(node.type) && text(node) === label
  )[0];
  assert.ok(found, `Button missing: ${label}`);
  return found.props;
}
function postCall(saveCallOutcome, listDispositions) {
  let closed = 0;
  const notifications = [];
  const store = {
    outcome: 'interested',
    outcomeNote: 'Agreed to send the proposal Friday.',
    meetingBooked: false,
    callbackScheduled: false,
    callDuration: 134,
    callContactName: 'Maria',
    callContactId: 'contact',
    callId: 'call',
    callSessionId: 'session',
    callPhoneNumber: '+13125550187',
    setOutcome: (outcome) => {
      store.outcome = outcome;
    },
    setOutcomeNote: (note) => {
      store.outcomeNote = note;
    }
  };
  const value = {
    data: {
      saveCallOutcome,
      ...(listDispositions ? { listDispositions } : {})
    },
    slots: {},
    labels: { workspace: copy, followUpPreparing: 'Saving…' },
    notify: (...args) => notifications.push(args)
  };
  const h = harness(
    '../../../packages/dialer-ui/src/components/post-call-view.tsx',
    'PostCallView',
    {
      '@ringee/dialer-core/store': { useCallStore: () => store },
      '../data/context': { useDialer: () => value }
    }
  );
  const props = {
    layout: 'workspace',
    onClose: () => {
      closed++;
    }
  };
  return { ...h, store, notifications, props, closed: () => closed };
}

test('Skip saves in-call notes and accepts only one submission before closing', async () => {
  const request = deferred();
  const writes = [];
  const h = postCall((input) => {
    writes.push(input);
    return request.promise;
  });
  const skip = button(h.render(h.props), copy.skip);
  const first = skip.onClick();
  await skip.onClick();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], {
    callId: 'call',
    callSessionId: 'session',
    outcomeNote: h.store.outcomeNote
  });
  assert.equal(h.closed(), 0);
  request.resolve();
  await first;
  assert.equal(h.closed(), 1);
});

test('failed save or skip preserves the note and selected outcome for retry', async () => {
  for (const label of [copy.save, copy.skip]) {
    const h = postCall(async () => {
      throw new Error('offline');
    });
    await button(h.render(h.props), label).onClick();
    const tree = await h.settle();
    assert.equal(h.closed(), 0);
    assert.equal(h.store.outcome, 'interested');
    assert.equal(h.store.outcomeNote, 'Agreed to send the proposal Friday.');
    assert.ok(nodes(tree, (node) => node.props?.role === 'alert').length);
    assert.equal(button(tree, copy.interested)['aria-pressed'], true);
    assert.equal(button(tree, label).disabled, false);
  }
});

test('wrap-up cannot save or skip while its meeting is being committed', async () => {
  const writes = [];
  const h = postCall(async (input) => {
    writes.push(input);
  });
  const tree = h.render({ ...h.props, pending: true });
  for (const label of [copy.save, copy.skip]) {
    const control = button(tree, label);
    assert.equal(control.disabled, true);
    await control.onClick();
  }
  assert.equal(writes.length, 0);
  assert.equal(h.closed(), 0);
});

test('redial saves the selected disposition and notes before closing and dialing, once', async () => {
  const request = deferred();
  const events = [];
  const h = postCall((input) => {
    events.push(['save', input]);
    return request.promise;
  });
  const onRedial = () => {
    assert.equal(h.closed(), 1, 'finish the previous wrap-up before dialing');
    events.push(['redial']);
  };
  const control = button(
    h.render({ ...h.props, onRedial }),
    copy.saveAndRedial
  );
  const first = control.onClick();
  await control.onClick();
  assert.equal(events.length, 1);
  assert.equal(events[0][1].outcome, 'interested');
  assert.equal(events[0][1].outcomeNote, h.store.outcomeNote);
  assert.equal(h.closed(), 0);
  request.resolve();
  await first;
  assert.deepEqual(
    events.map(([event]) => event),
    ['save', 'redial']
  );
});

test('a failed save never redials and leaves the wrap-up available for retry', async () => {
  let dials = 0;
  const h = postCall(async () => {
    throw new Error('offline');
  });
  await button(
    h.render({ ...h.props, onRedial: () => dials++ }),
    copy.saveAndRedial
  ).onClick();
  const tree = await h.settle();
  assert.equal(dials, 0);
  assert.equal(h.closed(), 0);
  assert.equal(h.store.outcomeNote, 'Agreed to send the proposal Friday.');
  assert.equal(button(tree, copy.saveAndRedial).disabled, false);
});

test('a rejected redial reports its own failure after saving and closing', async () => {
  const writes = [];
  let dials = 0;
  const h = postCall(async (input) => writes.push(input));
  await button(
    h.render({
      ...h.props,
      onRedial: async () => {
        dials++;
        throw new Error('line unavailable');
      }
    }),
    copy.saveAndRedial
  ).onClick();
  const tree = await h.settle();
  assert.equal(writes.length, 1);
  assert.equal(dials, 1);
  assert.equal(h.closed(), 1);
  assert.deepEqual(h.notifications, [
    ['success', copy.saved],
    ['error', copy.redialFailed]
  ]);
  assert.equal(nodes(tree, (node) => node.props?.role === 'alert').length, 0);
});

test('redial cannot discard notes before the call has an id or a session to save against', async () => {
  const h = postCall(async () => assert.fail('no call is identifiable yet'));
  h.store.callId = null;
  h.store.callSessionId = null;
  const control = button(
    h.render({ ...h.props, onRedial: () => assert.fail('must not dial') }),
    copy.saveAndRedial
  );
  assert.equal(control.disabled, true);
  await control.onClick();
  assert.equal(h.closed(), 0);
  assert.equal(h.store.outcomeNote, 'Agreed to send the proposal Friday.');
});

test('redial retains the exact custom disposition when several map to the same outcome', async () => {
  const writes = [];
  const h = postCall(
    async (input) => writes.push(input),
    async () => [
      { id: 'follow-up', label: 'Follow up', canonicalOutcome: 'follow_up' },
      { id: 'review', label: 'Needs Review', canonicalOutcome: 'follow_up' }
    ]
  );
  h.render({ ...h.props, onRedial: () => {} });
  let tree = await h.settle();
  button(tree, 'Needs Review').onClick();
  tree = h.render();
  await h.settle();
  await button(tree, copy.saveAndRedial).onClick();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].dispositionId, 'review');
  assert.equal(writes[0].outcome, 'follow_up');
});

test('incoming offers move inside the wrap-up and return to toasts after it closes', () => {
  const state = { postCallPhase: false, outcomeNote: 'Unsaved notes' };
  const campaign = { sessionId: null };
  const queue = [{ id: 'incoming', state: 'ringing', direction: 'inbound' }];
  const events = [];
  const api = {};
  const h = harness(
    '../src/features/calls/hooks/use.incoming.calls.tsx',
    'useIncomingCallToasts',
    {
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api },
      '../store/telnyx.store': {
        useTelnyxStore: (selector) => selector({ queue })
      },
      '../store/call.store': { useCallStore: (selector) => selector(state) },
      '@/features/dialer/store/dialer-session.store': {
        useDialerSessionStore: (selector) => selector(campaign)
      },
      sonner: {
        toast: {
          custom: (_render, options) => events.push(['show', options.id]),
          dismiss: (id) => events.push(['dismiss', id])
        }
      }
    }
  );
  h.render();
  state.postCallPhase = true;
  h.render();
  campaign.sessionId = 'campaign-session';
  h.render();
  campaign.sessionId = null;
  h.render();
  state.postCallPhase = false;
  h.render();
  assert.deepEqual(events, [
    ['show', 'incoming'],
    ['dismiss', 'incoming'],
    ['show', 'incoming'],
    ['dismiss', 'incoming'],
    ['show', 'incoming']
  ]);
  assert.equal(state.outcomeNote, 'Unsaved notes');
});

test('an incoming call rings during notes even while the ended call stays in the store', () => {
  const originalAudio = globalThis.Audio;
  let played = 0;
  let paused = 0;
  globalThis.Audio = class {
    play() {
      played++;
      return Promise.resolve();
    }
    pause() {
      paused++;
    }
  };
  try {
    const call = { postCallPhase: true };
    const telnyx = {
      queue: [{ state: 'ringing', direction: 'inbound' }],
      activeCall: { id: 'old', state: 'destroy' }
    };
    const h = harness(
      '../src/features/calls/hooks/use.incoming.audio.listener.ts',
      'useIncomingAudioListener',
      {
        '../store/call.store': { useCallStore: (selector) => selector(call) },
        '../store/telnyx.store': { useTelnyxStore: () => telnyx }
      }
    );
    h.render();
    assert.equal(played, 1);
    call.postCallPhase = false;
    telnyx.activeCall = { id: 'live', state: 'active' };
    h.render();
    assert.equal(played, 1);
    assert.equal(paused, 1, 'do not ring over a live conversation');
  } finally {
    globalThis.Audio = originalAudio;
  }
});

test('redial waits for a completed callback and respects the booking operation gate', async () => {
  const writes = [];
  let dials = 0;
  const h = postCall(async (input) => writes.push(input));
  const onRedial = () => {
    dials++;
  };
  let tree = h.render({ ...h.props, onRedial, pending: true });
  assert.equal(button(tree, copy.saveAndRedial).disabled, true);
  await button(tree, copy.saveAndRedial).onClick();
  assert.equal(writes.length, 0);
  assert.equal(dials, 0);
  h.store.outcome = 'callback_scheduled';
  h.store.callbackScheduled = false;
  h.store.callContactId = 'contact';
  // A host without a callback form may still log the canonical outcome.
  tree = h.render({ ...h.props, onRedial, onPendingChange: () => false });
  await button(tree, copy.saveAndRedial).onClick();
  assert.equal(writes.length, 0);
  assert.equal(dials, 0);
  assert.equal(h.closed(), 0);
});

function availability() {
  const requests = [];
  const api = {
    get: (url) => {
      const request = deferred();
      requests.push({ ...request, url });
      return request.promise;
    }
  };
  const h = harness(
    '../src/features/meetings/components/calendar/use-meetings-data.ts',
    'useOpenSlots',
    {
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api },
      './calendar-utils': {
        browserTimeZone: () => 'America/New_York',
        dateKey: (date) => date.toISOString().slice(0, 10)
      }
    }
  );
  const args = {
    calendarId: 'sales',
    date: new Date('2027-01-04T12:00:00Z'),
    duration: 30
  };
  return { ...h, requests, args };
}

test('changing calendar, day or duration immediately hides earlier times and ignores late replies', async () => {
  for (const patch of [
    { calendarId: 'demos' },
    { duration: 60 },
    { date: new Date('2027-01-05T12:00:00Z') }
  ]) {
    const h = availability();
    h.render(h.args);
    const next = h.render({ ...h.args, ...patch });
    assert.deepEqual(next.slots, []);
    assert.equal(next.loading, true);
    h.requests[1].resolve([
      { time: '14:00', available: true },
      { time: '15:00', available: false }
    ]);
    const current = await h.settle();
    assert.deepEqual(current.slots, ['14:00']);
    assert.equal(current.allSlots.length, 2);
    h.requests[0].resolve([{ time: '09:00', available: true }]);
    assert.deepEqual((await h.settle()).slots, ['14:00']);
  }
});

test('disabling availability invalidates an in-flight reply; failures offer no invented times', async () => {
  const h = availability();
  h.render(h.args);
  assert.deepEqual(h.render({ ...h.args, enabled: false }).slots, []);
  h.requests[0].resolve([{ time: '09:00', available: true }]);
  assert.deepEqual((await h.settle()).slots, []);
  h.render(h.args);
  h.requests[1].reject(new Error('calendar offline'));
  const failed = await h.settle();
  assert.equal(failed.failed, true);
  assert.deepEqual(failed.slots, []);
});

test('save and skip respect the shared operation gate and recheck whether closure is allowed', async () => {
  for (const label of [copy.save, copy.skip]) {
    const request = deferred();
    let allowClose = false;
    const pending = [];
    const h = postCall(() => request.promise);
    const tree = h.render({
      ...h.props,
      onPendingChange: (active) => {
        pending.push(active);
        return true;
      },
      canClose: () => allowClose
    });
    const saving = button(tree, label).onClick();
    request.resolve();
    await saving;
    assert.equal(h.closed(), 0);
    assert.deepEqual(pending, [true, false]);
    allowClose = true;
    await button(h.render(), label).onClick();
    assert.equal(h.closed(), 1);
  }
});

test('the live workspace atomically excludes saving and booking and locks the submitted note', () => {
  let booking;
  let detail;
  const store = {
    outcomeNote: 'Original note',
    outcome: 'interested',
    callDuration: 12,
    setOutcomeNote: (note) => {
      store.outcomeNote = note;
    },
    setMeetingBooked: () => {},
    setOutcome: () => {}
  };
  const useCallStore = Object.assign(() => store, { getState: () => store });
  const h = harness(
    '../../../packages/dialer-ui/src/components/active-call-modal.tsx',
    'ActiveCallModal',
    {
      '@ringee/dialer-core/store': { useCallStore },
      '../data/context': {
        useDialer: () => ({
          data: {},
          labels: { workspace: copy },
          recordingSettings: {},
          slots: {
            renderBookMeeting: (args) => {
              booking = args;
              return null;
            },
            renderContactInfo: (args) => {
              detail = args;
              return null;
            }
          }
        })
      }
    }
  );
  const props = {
    open: false,
    isPostCall: true,
    contactId: 'contact',
    number: '+13125550187',
    onPostCallClose: () => {}
  };
  const wrapUp = (tree) =>
    nodes(tree, (node) => node.type === 'PostCallView')[0].props;
  const note = (tree) =>
    nodes(tree, (node) => node.props?.id === 'active-call-notes')[0].props;
  let tree = h.render(props);
  assert.equal(wrapUp(tree).onPendingChange(true), true);
  tree = h.render();
  assert.equal(note(tree).readOnly, true);
  assert.equal(booking.disabled, true);
  assert.equal(booking.onPendingChange(true), false);
  note(tree).onChange({ target: { value: 'Changed after submit' } });
  assert.equal(store.outcomeNote, 'Original note');
  wrapUp(tree).onPendingChange(false);
  tree = h.render();
  assert.equal(note(tree).readOnly, false);
  assert.equal(booking.onPendingChange(true), true);
  assert.equal(wrapUp(tree).onPendingChange(true), false);
  assert.equal(wrapUp(tree).canClose(), false);
  booking.onPendingChange(false);
  booking.onBooked();
  h.render();
  assert.equal(detail.refreshKey, 1);
  assert.equal(store.outcomeNote, 'Original note');

  tree = h.render({ ...props, compact: true });
  assert.equal(wrapUp(tree).onBookingPendingChange(true), true);
  assert.equal(wrapUp(tree).onPendingChange(true), false);
  tree = h.render();
  assert.equal(wrapUp(tree).pending, true);
  assert.equal(wrapUp(tree).canClose(), false);
  wrapUp(tree).onBookingPendingChange(false);
});
