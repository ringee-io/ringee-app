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
  new Function('require', 'module', 'exports', 'window', js)(
    (name) => {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return native(name);
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name === '@ringee/frontend-shared/lib/utils')
        return { cn: (...values) => values.filter(Boolean).join(' ') };
      return new Proxy({}, { get: (_target, key) => String(key) });
    },
    module,
    module.exports,
    overrides.__window ?? globalThis.window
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
  const timers = new Map();
  const listeners = new Map();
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
      __window: {
        setInterval: (fn) => {
          const id = Symbol();
          timers.set(id, fn);
          return id;
        },
        clearInterval: (id) => timers.delete(id),
        addEventListener: (name, fn) => listeners.set(name, fn),
        removeEventListener: (name, fn) => {
          if (listeners.get(name) === fn) listeners.delete(name);
        }
      },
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
  return { ...h, requests, args, timers, listeners };
}

test('availability refreshes during a call and on focus, then retires its polling when disabled', async () => {
  const h = availability();
  h.render(h.args);
  h.requests[0].resolve([{ time: '09:00', available: true }]);
  assert.deepEqual((await h.settle()).slots, ['09:00']);
  [...h.timers.values()][0]();
  h.requests[1].resolve([]);
  assert.deepEqual((await h.settle()).slots, []);
  h.listeners.get('focus')();
  h.requests[2].reject(new Error('provider unavailable'));
  assert.equal((await h.settle()).failed, true);
  h.render({ ...h.args, enabled: false });
  assert.equal(h.timers.size, 0);
  assert.equal(h.listeners.size, 0);
});

test('an imported Google reservation never advertises an AI confirmation call', () => {
  const h = harness(
    '../src/features/meetings/components/calendar/calendar-utils.ts',
    'aiCallAt',
    {}
  );
  const meeting = {
    source: 'external_calendar',
    aiFollowUpEligible: false,
    scheduledAt: '2099-01-05T10:00:00Z'
  };
  assert.equal(
    h.render(
      meeting,
      { calendarIds: new Set(['calendar']), offsetMinutes: 15 },
      'calendar',
      new Date('2099-01-05T08:00:00Z')
    ),
    null
  );
});

test('a Google read failure keeps Ringee appointments visible and reports the incomplete refresh', async () => {
  const meeting = {
    id: 'ringee-booking',
    scheduledAt: '2099-01-05T10:00:00Z',
    duration: 30
  };
  const h = harness(
    '../src/features/meetings/components/calendar/use-meetings-data.ts',
    'useMeetingsData',
    {
      __window: { setInterval: () => 1, clearInterval: () => {} },
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api }
    }
  );
  const api = {
    get: async (url) => {
      if (url.startsWith('/calendar/external-events'))
        throw new Error('Google unavailable');
      if (url.startsWith('/meetings'))
        return { data: [meeting], meta: { totalPages: 1, total: 1 } };
      return [];
    }
  };
  h.render({
    from: new Date('2099-01-05T00:00:00Z'),
    to: new Date('2099-01-06T00:00:00Z')
  });
  const result = await h.settle();
  assert.equal(result.meetings[0].id, meeting.id);
  assert.equal(result.failed, false);
  assert.equal(result.importFailed, true);

  // The calendar draws that result: the grid with the Ringee booking, and the
  // failed import reported beside it rather than in its place.
  let data = result;
  const calendar = harness(
    '../src/features/meetings/components/calendar/meetings-calendar.tsx',
    'MeetingsCalendarReady',
    calendarPageStubs(() => data)
  );
  const now = new Date('2099-01-05T08:00:00Z');
  let tree = calendar.render({ now });
  const grid = () => nodes(tree, (node) => node.type === 'TimeGrid')[0];
  assert.deepEqual(
    grid().props.meetings.map((m) => m.id),
    [meeting.id]
  );
  const notice = nodes(tree, (node) => node.props?.role === 'status')[0];
  assert.match(text(notice), /importFailed/);
  assert.doesNotMatch(text(tree), /failedTitle/);

  // Only a failure to read Ringee's own meetings replaces the grid.
  data = { ...result, failed: true };
  tree = calendar.render({ now });
  assert.equal(grid(), undefined);
  assert.match(text(tree), /failedTitle/);
});

/** What the calendar page needs around it, with its data supplied by `data`. */
function calendarPageStubs(data) {
  const store = (state) =>
    Object.assign((select) => select(state), { getState: () => state });
  const from = new Date('2099-01-05T00:00:00Z');
  return {
    __window: {
      location: { search: '', href: 'https://ringee.test/dashboard/meetings' },
      history: { replaceState: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    'next-intl': { useTranslations: () => (key) => key },
    'date-fns': { startOfDay: (date) => date },
    // Only a link from Activities (`?meeting=`, `?book=`) asks for anything.
    '@ringee/frontend-shared/hooks/use.api': {
      useApi: () => ({ get: async () => ({}) })
    },
    '@/features/ai-voice-agents/automations/store': {
      useVoiceAgentsRail: store({ open: false, setOpen: () => {} })
    },
    '@/features/calls/store/dialer.store': {
      useDialerStore: store({ quickDial: false, setQuickDial: () => {} })
    },
    '@/features/settings/store/settings-dialog.store': {
      useSettingsDialogStore: store({ openSettings: () => {} })
    },
    './calendar-parts': {
      DrawerEdge: 'DrawerEdge',
      Segmented: 'Segmented',
      useDrawerExit: () => ({ shown: null, leaving: false })
    },
    './calendar-utils': {
      aiCallAt: () => null,
      atTime: () => from,
      calendarIdOf: (m, fallback) => m.calendarId ?? fallback,
      contactName: () => '',
      findCalendar: () => null,
      hhmm: () => '00:00',
      inView: () => true,
      isUpcoming: () => true,
      meetingStart: (m) => new Date(m.scheduledAt),
      viewRange: () => ({ from, to: new Date('2099-01-12T00:00:00Z') }),
      weekDays: () => Array.from({ length: 7 }, () => from),
      useCalendarFormat: () => ({
        longDay: () => '',
        monthYear: () => '',
        weekEnds: () => ({})
      })
    },
    './use-meetings-data': {
      useMeetingsData: () => data(),
      useReminderPlan: () => ({ plan: null, pilot: false, remindersOn: false })
    }
  };
}

test('a multi-day import is drawn in every day it covers, its details still the whole event', async () => {
  // Local dates: the grid draws in the browser's zone, whatever it is.
  const at = (day, hour = 0) => new Date(2099, 0, day, hour);
  const multiDay = {
    id: 'offsite',
    source: 'external_calendar',
    aiFollowUpEligible: false,
    title: '[Google Calendar] Offsite',
    scheduledAt: at(5, 12).toISOString(),
    duration: 2 * 24 * 60,
    location: null,
    calendarId: 'calendar',
    calendar: null,
    createdAt: at(1).toISOString()
  };
  const sameDay = {
    ...multiDay,
    id: 'lunch',
    scheduledAt: at(8, 12).toISOString(),
    duration: 60
  };
  const api = {
    get: async (url) =>
      url.startsWith('/calendar/external-events')
        ? [multiDay, sameDay]
        : { data: [], meta: { totalPages: 1, total: 0 } }
  };
  const h = harness(
    '../src/features/meetings/components/calendar/use-meetings-data.ts',
    'useMeetingsData',
    {
      __window: { setInterval: () => 1, clearInterval: () => {} },
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api }
    }
  );
  h.render({ from: at(4), to: at(11) });
  const { meetings } = await h.settle();
  const pieces = meetings.filter((m) => m.span);
  assert.deepEqual(
    pieces.map((m) => [m.scheduledAt, m.duration]),
    [
      [at(5, 12).toISOString(), 12 * 60],
      [at(6).toISOString(), 24 * 60],
      [at(7).toISOString(), 12 * 60]
    ]
  );
  assert.equal(new Set(pieces.map((m) => m.id)).size, 3);
  for (const piece of pieces)
    assert.deepEqual(piece.span, {
      scheduledAt: multiDay.scheduledAt,
      duration: multiDay.duration
    });
  const lunch = meetings.find((m) => m.id === 'lunch');
  assert.equal(lunch.duration, 60);
  assert.equal(lunch.span, undefined);
});

test('the side column refreshes its upcoming meetings on the grid clock', async () => {
  const urls = [];
  const timers = [];
  const api = {
    get: async (url) => {
      urls.push(url);
      return url.startsWith('/calendar/')
        ? []
        : { data: [], meta: { totalPages: 1, total: 0 } };
    }
  };
  const h = harness(
    '../src/features/meetings/components/calendar/use-meetings-data.ts',
    'useMeetingsData',
    {
      __window: {
        setInterval: (fn) => timers.push(fn),
        clearInterval: () => {}
      },
      '@ringee/frontend-shared/hooks/use.api': { useApi: () => api }
    }
  );
  h.render({
    from: new Date('2099-01-05T00:00:00Z'),
    to: new Date('2099-01-06T00:00:00Z')
  });
  await h.settle();
  const upcoming = () =>
    urls.filter((url) => url.startsWith('/meetings?upcoming=true')).length;
  assert.equal(timers.length, 1);
  assert.equal(upcoming(), 1);
  timers[0]();
  await h.settle();
  assert.equal(upcoming(), 2);
});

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

function campaignDisposition(t) {
  const attempt = {
    attemptId: 'attempt-1',
    callStatus: 'in_call',
    dispositionRequired: false,
    availableDispositions: [
      { id: 'interested', code: 'interested', label: 'Interested' },
      {
        id: 'callback',
        code: 'callback',
        label: 'Call back',
        triggersCallback: true
      }
    ]
  };
  const session = { status: 'in_call' };
  const lead = {
    currentLead: {
      id: 'lead-1',
      contact: { id: 'contact-1', phoneNumber: '+13125550187' }
    }
  };
  const writes = [];
  let accept = async () => true;
  const listeners = new Map();
  const previousWindow = globalThis.window;
  globalThis.window = {
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type, handler) => {
      if (listeners.get(type) === handler) listeners.delete(type);
    }
  };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const h = harness(
    '../src/features/dialer/components/disposition-panel.tsx',
    'DispositionPanel',
    {
      'next-intl': { useTranslations: () => (key) => key },
      '../store/dialer-attempt.store': {
        useDialerAttemptStore: Object.assign((select) => select(attempt), {
          getState: () => attempt
        })
      },
      '../store/dialer-session.store': {
        useDialerSessionStore: (select) => select(session)
      },
      '../store/dialer-lead.store': {
        useDialerLeadStore: (select) => select(lead)
      },
      '../hooks/use-dispose-lead': {
        useDisposeLead: () => ({
          submitting: false,
          dispose: (input) => {
            writes.push(input);
            return accept(input);
          }
        })
      },
      '@ringee/frontend-shared/lib/shortcuts': { shortcutAllowed: () => true },
      sonner: { toast: { error: () => {}, success: () => {} } }
    }
  );
  const render = () =>
    h.render({ callId: 'call-1', children: (slots) => slots });
  const grid = (tree) =>
    nodes(tree.outcomes, (node) => node.type === 'DispositionGrid')[0].props;
  const notes = (tree) =>
    nodes(tree.notes, (node) => node.props?.id === 'dispo-note')[0].props;
  const booking = (tree) =>
    nodes(tree.scheduling, (node) => node.type === 'BookMeetingForm')[0].props;
  return {
    ...h,
    render,
    attempt,
    session,
    lead,
    writes,
    listeners,
    grid,
    notes,
    booking,
    setAccept: (fn) => {
      accept = fn;
    }
  };
}

test('campaign outcomes never hang up; save once at hang-up and preserve the draft after failure', async (t) => {
  const f = campaignDisposition(t);
  let tree = f.render();
  f.grid(tree).onSelect(f.attempt.availableDispositions[0]);
  f.notes(tree).onChange({ target: { value: 'Send the logistics proposal.' } });
  tree = f.render();
  assert.equal(f.writes.length, 0);
  assert.equal(button(tree.submit, 'submitOnHangup').disabled, true);
  f.setAccept(async () => false);
  f.attempt.callStatus = 'ended';
  f.attempt.dispositionRequired = true;
  f.session.status = 'wrap_up';
  f.render();
  tree = await f.settle();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].note, 'Send the logistics proposal.');
  assert.equal(f.grid(tree).selectedCode, 'interested');
  assert.equal(f.notes(tree).value, 'Send the logistics proposal.');
  assert.equal(
    nodes(tree.submit, (node) => node.props?.role === 'alert').length,
    1
  );
  f.setAccept(async () => true);
  await button(tree.submit, 'submitNextEnter').onClick();
  assert.equal(f.writes.length, 2);
});

test('campaign preview notes survive attempt creation and clear only for the next lead', async (t) => {
  const f = campaignDisposition(t);
  f.attempt.attemptId = null;
  f.attempt.callStatus = null;
  f.session.status = 'reserved';
  let tree = f.render();
  f.notes(tree).onChange({
    target: { value: 'Ask about their Chicago office.' }
  });
  f.attempt.attemptId = 'attempt-1';
  f.attempt.callStatus = 'dialing';
  f.session.status = 'dialing';
  tree = f.render();
  assert.equal(f.notes(tree).value, 'Ask about their Chicago office.');
  f.lead.currentLead = { ...f.lead.currentLead, id: 'lead-2' };
  f.render();
  tree = await f.settle();
  assert.equal(f.notes(tree).value, '');
});

test('campaign booking and saving exclude each other and deferred auto-save waits for the booking', async (t) => {
  const f = campaignDisposition(t);
  let tree = f.render();
  f.grid(tree).onSelect(f.attempt.availableDispositions[0]);
  tree = f.render();
  assert.equal(f.booking(tree).onPendingChange(true), true);
  assert.equal(f.booking(tree).onPendingChange(true), false);
  tree = f.render();
  assert.equal(tree.busy, true);
  assert.equal(f.notes(tree).readOnly, true);
  f.attempt.callStatus = 'ended';
  f.attempt.dispositionRequired = true;
  f.session.status = 'wrap_up';
  tree = f.render();
  assert.equal(f.writes.length, 0);
  f.booking(tree).onPendingChange(false);
  f.render();
  await f.settle();
  assert.equal(f.writes.length, 1);
});

test('a campaign callback without its date waits for the agent after hang-up', async (t) => {
  const f = campaignDisposition(t);
  let tree = f.render();
  f.grid(tree).onSelect(f.attempt.availableDispositions[1]);
  tree = f.render();
  f.attempt.callStatus = 'ended';
  f.attempt.dispositionRequired = true;
  f.session.status = 'wrap_up';
  tree = f.render();
  await f.settle();
  assert.equal(f.writes.length, 0);
  assert.equal(button(tree.submit, 'submitNextEnter').disabled, true);
  assert.equal(tree.hasPendingOutcome, true);
});

test('the campaign disposition hook admits a single write until its request settles', async () => {
  const request = deferred();
  const writes = [];
  const attempt = { attemptId: 'attempt-1', clear: () => {} };
  const session = {
    closeAfterLead: true,
    clear: () => {},
    setStatus: () => {}
  };
  const h = harness(
    '../src/features/dialer/hooks/use-dispose-lead.ts',
    'useDisposeLead',
    {
      'next-intl': { useTranslations: () => (key) => key },
      '@ringee/frontend-shared/hooks/use.api': {
        useApi: () => ({
          post: (_url, body) => {
            writes.push(body);
            return request.promise;
          }
        })
      },
      '../store/dialer-attempt.store': {
        useDialerAttemptStore: { getState: () => attempt }
      },
      '../store/dialer-session.store': {
        useDialerSessionStore: { getState: () => session }
      },
      '../store/dialer-lead.store': {
        useDialerLeadStore: { getState: () => ({ clear: () => {} }) }
      },
      sonner: { toast: { success: () => {}, error: () => {} } }
    }
  );
  const hook = h.render();
  const first = hook.dispose({
    dispositionCode: 'interested',
    note: 'Original note'
  });
  assert.equal(await hook.dispose({ dispositionCode: 'voicemail' }), false);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].closeSession, true);
  assert.equal(writes[0].note, 'Original note');
  request.resolve({ sessionClosed: true });
  assert.equal(await first, true);
});

test('the campaign call lookup survives hang-up and a late webhook without leaking into the next lead', () => {
  const lookupIds = [];
  let resolved = false;
  const attempt = { attemptId: 'attempt-1' };
  const tracked = {
    state: 'active',
    attemptId: 'attempt-1',
    call: { telnyxIDs: { telnyxSessionId: 'provider-session-1' } }
  };
  const h = harness(
    '../src/features/dialer/components/agent-workspace.tsx',
    'AgentWorkspace',
    {
      'next-intl': { useTranslations: () => (key) => key },
      'next/navigation': { useRouter: () => ({ push: () => {} }) },
      '../hooks/use-dialer-session': {
        useDialerSession: () => ({ sessionId: 'session-1', status: 'wrap_up' })
      },
      '../hooks/use-dialer-events': { useDialerEvents: () => {} },
      '../hooks/use-dialer-call': {
        useDialerCallEngine: () => ({ dial: () => {} })
      },
      '../store/dialer-call.store': {
        // The test focuses on lookup lifetime; browser unload prompts are
        // covered separately and do not participate in this render harness.
        isLiveCallState: () => false,
        useDialerCallStore: (select) => select(tracked)
      },
      '../store/dialer-attempt.store': {
        useDialerAttemptStore: (select) => select(attempt)
      },
      '../store/dialer-lead.store': {
        useDialerLeadStore: (select) => select({ currentLead: null })
      },
      '@/features/calls/store/telnyx.store': {
        useTelnyxStore: (select) => select({ status: 'registered' })
      },
      '@/features/transcription': {
        useCallIdBySession: (id) => {
          lookupIds.push(id);
          return resolved && id ? 'ringee-call-1' : null;
        }
      }
    }
  );
  const props = { campaignId: 'campaign-1' };
  const callId = (tree) =>
    nodes(tree, (node) => node.type === 'DispositionPanel')[0].props.callId;
  assert.equal(callId(h.render(props)), null);
  tracked.call = null;
  tracked.attemptId = null;
  tracked.state = 'destroy';
  assert.equal(callId(h.render()), null);
  assert.equal(lookupIds.at(-1), 'provider-session-1');
  resolved = true;
  assert.equal(callId(h.render()), 'ringee-call-1');
  attempt.attemptId = 'attempt-2';
  assert.equal(callId(h.render()), null);
  assert.equal(lookupIds.at(-1), null);
});

test('the script column offers the transcript of the call just ended, and leaves the live call to the call bar', () => {
  const tracked = {
    state: 'active',
    attemptId: 'attempt-1',
    call: { telnyxIDs: { telnyxSessionId: 'provider-session-1' } }
  };
  const h = harness(
    '../src/features/dialer/components/agent-workspace.tsx',
    'AgentWorkspace',
    {
      __window: { addEventListener: () => {}, removeEventListener: () => {} },
      'next-intl': { useTranslations: () => (key) => key },
      'next/navigation': { useRouter: () => ({ push: () => {} }) },
      '../hooks/use-dialer-session': {
        useDialerSession: () => ({ sessionId: 'session-1', status: 'wrap_up' })
      },
      '../hooks/use-dialer-events': { useDialerEvents: () => {} },
      '../hooks/use-dialer-call': {
        useDialerCallEngine: () => ({ dial: () => {} })
      },
      '../store/dialer-call.store': {
        isLiveCallState: (state) => state === 'active',
        useDialerCallStore: (select) => select(tracked)
      },
      '../store/dialer-attempt.store': {
        useDialerAttemptStore: (select) => select({ attemptId: 'attempt-1' })
      },
      '../store/dialer-lead.store': {
        useDialerLeadStore: (select) =>
          select({
            currentLead: { id: 'lead-1', contact: { id: 'contact-1' } }
          })
      },
      '@/features/calls/store/telnyx.store': {
        useTelnyxStore: (select) => select({ status: 'registered' })
      },
      '@/features/transcription': {
        useCallIdBySession: (id) => (id ? 'ringee-call-1' : null)
      }
    }
  );
  const scriptCallId = (tree) => {
    const workspace = nodes(
      tree,
      (node) => node.type === 'DispositionPanel'
    )[0].props.children({
      outcomes: null,
      notes: 'notes',
      scheduling: null,
      submit: null,
      busy: false,
      hasPendingOutcome: false,
      contactRefreshKey: 0
    });
    return nodes(workspace, (node) => node.type === 'ScriptPanel')[0].props
      .transcriptionCallId;
  };
  assert.equal(scriptCallId(h.render({ campaignId: 'campaign-1' })), null);
  tracked.state = 'hangup';
  assert.equal(scriptCallId(h.render()), 'ringee-call-1');
});
