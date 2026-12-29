import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { mock, test } from 'node:test';
import { createTranslator } from 'next-intl';
import ts from 'typescript';

// The floating assistant, in the browser: what it makes of what the server
// says, and what it lets each person see. Times read as theirs, in New York.
process.env.TZ = 'America/New_York';

const SRC = new URL('../src/', import.meta.url);
const FEATURE = new URL('features/assistant/', SRC);
const PACKAGES = new URL('../../../packages/', import.meta.url);
const native = createRequire(import.meta.url);
const React = native('react');
const { renderToStaticMarkup } = native('react-dom/server');

const read = (url) => fs.readFileSync(url, 'utf8');
const LOCALES = new URL('i18n/locales/', SRC);
/** The ones that have their own words. The regional ones inherit them. */
const LANGUAGES = fs
  .readdirSync(LOCALES)
  .filter((locale) => /^[a-z]{2}$/.test(locale));
const wordsIn = (locale, name) =>
  JSON.parse(read(new URL(`${locale}/${name}.json`, LOCALES)));

/** `next-intl` for somebody who reads that language. */
function intlFor(locale) {
  const messages = Object.fromEntries(
    ['assistant', 'calls', 'campaigns'].map((name) => [
      name,
      wordsIn(locale, name)
    ])
  );
  return {
    useLocale: () => locale,
    useTranslations: (namespace) =>
      createTranslator({
        locale,
        messages,
        namespace,
        timeZone: 'UTC',
        onError: (error) => assert.fail(`${locale}: ${error.message}`)
      })
  };
}
const { useTranslations } = intlFor('en');

/** The feature's own modules, with a stand-in for whatever is given. */
function feature(standIns = {}) {
  const loaded = new Map();
  const load = (url) => {
    const file = ['', '.ts', '.tsx', '/index.ts']
      .map((end) => new URL(`${url.href}${end}`))
      .find((item) => fs.statSync(item, { throwIfNoEntry: false })?.isFile());
    assert.ok(file, `No module at ${url.href}`);
    if (loaded.has(file.href)) return loaded.get(file.href).exports;
    const module = { exports: {} };
    loaded.set(file.href, module);
    const { outputText } = ts.transpileModule(read(file), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true
      }
    });
    new Function('require', 'module', 'exports', outputText)(
      (name) => {
        if (Object.hasOwn(standIns, name)) return standIns[name];
        if (name.startsWith('.')) return load(new URL(name, file));
        if (name.startsWith('@/')) return load(new URL(name.slice(2), SRC));
        if (name === '@ringee/dialer-core/phone')
          return load(new URL('dialer-core/src/phone/index', PACKAGES));
        return createRequire(file)(name);
      },
      module,
      module.exports
    );
    return module.exports;
  };
  return (path) => load(new URL(path, FEATURE));
}

const lib = feature();
const thread = lib('lib/thread');
const cards = lib('lib/cards');
const richText = lib('lib/rich-text');
const format = lib('lib/format');
const page = lib('lib/page');
const { stepKey } = lib('lib/steps');

// ── What it is made of ────────────────────────────────────────────

const PRIYA = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  name: 'Priya Shah',
  company: 'Coastal Supply Co.',
  phoneNumber: '+13055550164',
  timezone: 'America/Los_Angeles'
};
const DANIEL = { ...PRIYA, id: 'd', name: 'Daniel Ortiz' };

const turnOf = (parts = {}) => ({
  id: 't1',
  text: 'Talked to Priya, call her back Friday at 10',
  createdAt: '2026-11-04T15:00:00.000Z',
  end: null,
  steps: [],
  replies: [],
  actions: [],
  ...parts
});
const actionOf = (parts = {}) => ({
  id: 'a1',
  stepId: null,
  createdAt: '2026-11-04T15:00:00.000Z',
  state: 'done',
  card: null,
  approval: null,
  canUndo: false,
  expiresAt: null,
  error: null,
  errorCode: null,
  ...parts
});
const callbackCard = (parts = {}) => ({
  type: 'callback_scheduled',
  callbackId: 'cb1',
  contact: PRIYA,
  at: '2026-11-06T15:00:00.000Z',
  note: 'Asked for pricing',
  ...parts
});
const outcomeCard = {
  type: 'outcome_saved',
  callId: 'call1',
  contact: PRIYA,
  outcome: 'interested',
  disposition: null,
  note: 'Wants a demo'
};
const approvalOf = (parts = {}) => ({
  type: 'agent_call',
  title: 'Start an AI call',
  contact: PRIYA,
  phoneNumber: PRIYA.phoneNumber,
  from: '+14155550142',
  agent: { name: 'Demo booking', type: 'appointment_booking', voice: 'Sofia' },
  name: null,
  at: null,
  count: null,
  details: [],
  spendsCredit: true,
  ...parts
});
const pending = (approval) =>
  actionOf({
    state: 'pending',
    approval,
    expiresAt: '2026-11-04T15:30:00.000Z'
  });
const NOW = Date.parse('2026-11-04T15:05:00.000Z');

// ── The conversation, from the stream and from the server ─────────

const EVENTS = [
  {
    type: 'turn_started',
    turnId: 't1',
    text: 'Talked to Priya',
    createdAt: '2026-11-04T15:00:00.000Z'
  },
  { type: 'tool_started', toolCallId: 's1', step: 'find_contacts' },
  {
    type: 'tool_completed',
    toolCallId: 's1',
    ok: true,
    step: 'find_contacts',
    state: 'done',
    facts: { name: 'Priya Shah' }
  },
  {
    type: 'tool_event',
    kind: 'action',
    payload: actionOf({ card: callbackCard() })
  },
  { type: 'message_started', messageId: 'm1', role: 'assistant' },
  { type: 'text_delta', messageId: 'm1', delta: 'Done. ' },
  { type: 'text_delta', messageId: 'm1', delta: 'Friday at 10.' },
  {
    type: 'message_completed',
    messageId: 'm1',
    content: 'Done. Friday at 10.'
  },
  { type: 'completed', finishReason: 'stop', turnId: 't1' }
];
const play = (events, turns = []) => events.reduce(thread.applyEvent, turns);

test('the stream builds the turn, and hearing it twice changes nothing', () => {
  const turns = play(EVENTS);
  assert.deepEqual(turns, [
    turnOf({
      text: 'Talked to Priya',
      end: 'stop',
      steps: [
        {
          id: 's1',
          kind: 'find_contacts',
          state: 'done',
          facts: { name: 'Priya Shah' }
        }
      ],
      replies: [{ id: 'm1', text: 'Done. Friday at 10.' }],
      actions: [actionOf({ card: callbackCard() })]
    })
  ]);
  assert.deepEqual(play(EVENTS, turns), turns);
});

test("the server's copy does not undo what the stream already told", () => {
  const live = play(EVENTS);
  const earlier = turnOf({
    text: 'Talked to Priya',
    steps: [{ id: 's1', kind: 'find_contacts', state: 'running', facts: {} }]
  });
  assert.deepEqual(thread.mergeThread(live, [earlier]), live);
  assert.deepEqual(thread.mergeThread([earlier], live), live);
});

test('a card only moves forward, and keeps the link that is given once', () => {
  const session = actionOf({
    approval: approvalOf({ type: 'create_session' }),
    joinUrl: 'https://ringee.example/join/secret'
  });
  const turns = [turnOf({ actions: [session] })];
  const after = (incoming) =>
    thread.withAction(turns, { ...session, ...incoming })[0].actions[0];
  assert.equal(after({ joinUrl: undefined }).joinUrl, session.joinUrl);
  assert.equal(after({ state: 'pending' }).state, 'done');
  assert.equal(after({ state: 'undone' }).state, 'undone');

  const ended = actionOf({
    approval: approvalOf(),
    agentCall: { callId: 'c', status: 'completed', live: false }
  });
  const [turn] = thread.withAction([turnOf({ actions: [ended] })], {
    ...ended,
    agentCall: { callId: 'c', status: 'ringing', live: true }
  });
  assert.equal(turn.actions[0].agentCall.live, false);
});

test('half a reply is never read as a whole one', () => {
  const started = play(EVENTS.slice(0, 6));
  assert.equal(started[0].replies[0].text, 'Done. ');
  // The connection fell, and what was said meanwhile is not known.
  assert.deepEqual(thread.afterReconnect(started)[0].replies, []);
  // One whose beginning was missed waits for its whole text.
  const late = play([EVENTS[0], EVENTS[6]]);
  assert.deepEqual(late[0].replies, []);
  assert.deepEqual(play([EVENTS[7]], late)[0].replies, [
    { id: 'm1', text: 'Done. Friday at 10.' }
  ]);
});

test('an answer that the model withdrew leaves the screen', () => {
  const turns = play([
    ...EVENTS.slice(0, 6),
    { type: 'message_completed', messageId: 'm1', content: '' },
    { type: 'completed', finishReason: 'refusal', turnId: 't1' }
  ]);
  assert.deepEqual(turns[0].replies, []);
  assert.equal(turns[0].end, 'refusal');
});

test('what was running when it was stopped does not count as done', () => {
  const turns = play([
    ...EVENTS.slice(0, 3),
    { type: 'tool_started', toolCallId: 's2', step: 'schedule_callback' },
    { type: 'completed', finishReason: 'cancelled', turnId: 't1' }
  ]);
  assert.deepEqual(
    turns[0].steps.map((step) => step.state),
    ['done', 'skipped']
  );
  assert.equal(thread.runningTurn(turns), null);
});

test('an approval waits until it is answered or its time is over', () => {
  const turns = [turnOf({ end: 'stop', actions: [pending(approvalOf())] })];
  assert.equal(thread.waitingActions(turns, NOW).length, 1);
  const later = Date.parse('2026-11-04T15:30:00.000Z');
  assert.equal(thread.waitingActions(turns, later).length, 0);
  assert.equal(cards.stateOf(turns[0].actions[0], later), 'expired');
  // Nothing was done yet, but asking again would leave two of them waiting.
  assert.equal(thread.changedSomething(turns[0]), true);
});

// ── Cards ─────────────────────────────────────────────────────────

test('what one message changed is one card, undone at once only when all can be', () => {
  const outcome = actionOf({ id: 'a1', card: outcomeCard });
  const callback = actionOf({ id: 'a2', card: callbackCard(), canUndo: true });
  const [changes, approval, offers] = cards.cardBlocksOf(
    turnOf({
      actions: [
        outcome,
        pending(approvalOf()),
        callback,
        ...['o1', 'o2'].map((id) =>
          actionOf({
            id,
            card: {
              type: 'call_offer',
              contact: PRIYA,
              phoneNumber: PRIYA.phoneNumber
            }
          })
        )
      ].map((action, index) => ({ ...action, id: `a${index}` }))
    })
  );
  assert.deepEqual(
    [changes.type, approval.type, offers.type],
    ['changes', 'approval', 'offers']
  );
  assert.equal(changes.actions.length, 2);
  // Offered twice, it is one button.
  assert.equal(offers.cards.length, 1);

  assert.equal(cards.thingsIn([outcome, callback]), 3);
  assert.equal(cards.undoOf([outcome, callback]).all, null);
  assert.equal(cards.undoOf([callback]).all.length, 1);
  assert.equal(
    cards.undoOf([{ ...callback, state: 'undone', canUndo: false }]).undone,
    true
  );
});

// ── What the model writes ─────────────────────────────────────────

const markupOf = (text) =>
  renderToStaticMarkup(React.createElement(richText.RichText, { text }));

test('an answer never becomes a link, an image or markup', () => {
  const markup = markupOf(
    [
      '![x](https://evil.example/p.png?d=secret)',
      '[Open](https://evil.example)',
      '<img src=x onerror=alert(1)>',
      'https://evil.example'
    ].join('\n\n')
  );
  assert.doesNotMatch(markup, /<(a|img)\b/);
  assert.match(markup, /!\[x\]\(https:\/\/evil\.example/);
});

test('an answer carries paragraphs, bold and lists, whole or half written', () => {
  assert.match(markupOf('**Three things**\n\n1. Call\n2. Write'), /<ol\b/);
  assert.match(markupOf('A **good** week'), /<strong[^>]*>good<\/strong>/);
  assert.deepEqual(
    richText.pointsOf(['**Now**: Sam, at 10', '**Next:** Mei, at 11']),
    [
      { label: 'Now', text: 'Sam, at 10' },
      { label: 'Next', text: 'Mei, at 11' }
    ]
  );
  assert.equal(richText.whileWriting('A **go'), 'A **go**');
  assert.equal(richText.whileWriting('A **good*'), 'A **good**');
  assert.equal(
    richText.plainText('A **good** week, 5 * 2'),
    'A good week, 5 * 2'
  );
});

// ── Where it is ───────────────────────────────────────────────────

test('it gives the bottom of the page to whoever writes there', () => {
  const places = {
    '/dashboard/call': 'bar',
    '/dashboard/ai-voice-agents': 'bar',
    '/dashboard/ai-pipeline': 'bar',
    '/dashboard/ai': 'button',
    '/dashboard/ai/3f0c': 'button',
    '/dashboard/inbox': 'button',
    '/dashboard/dialer/3f0c': 'hidden'
  };
  for (const [path, place] of Object.entries(places))
    assert.equal(page.placeOf(path), place, path);
});

test('it is in the middle of the window, as near as what is around it allows', () => {
  const { sidesOf } = lib('hooks/use-screen');
  /** Where the room for the bar starts, how wide it is, and its middle. */
  const roomIn = (page) => {
    const { window, left = 0, right = window } = page;
    const sides = sidesOf({ covered: 0, air: 21, ...page, left, right });
    const from = left + sides.left;
    const to = right - sides.right;
    return { from, width: to - from, middle: (from + to) / 2 };
  };

  // The menu open or folded, quick call, and a drawer that leaves room.
  for (const page of [
    { window: 1440, left: 256 },
    { window: 1440, left: 48 },
    { window: 1280, left: 256, right: 960 },
    { window: 1920, left: 256, covered: 460 }
  ]) {
    const { middle, width } = roomIn(page);
    assert.equal(middle, page.window / 2, JSON.stringify(page));
    assert.ok(width >= 560, JSON.stringify(page));
  }

  // The menu or a panel is in the way: whole, right beside it.
  assert.deepEqual(roomIn({ window: 1060, left: 256 }), {
    from: 277,
    width: 560,
    middle: 557
  });
  assert.deepEqual(roomIn({ window: 1440, left: 48, right: 896 }), {
    from: 315,
    width: 560,
    middle: 595
  });

  // Narrower than the bar: all of the page, and none of what covers it.
  assert.deepEqual(roomIn({ window: 390, air: 12 }), {
    from: 12,
    width: 366,
    middle: 195
  });
  assert.deepEqual(roomIn({ window: 1152, left: 256, covered: 460 }), {
    from: 277,
    width: 394,
    middle: 474
  });
});

test('its colors are for the light theme as much as for the dark one', () => {
  const folder = new URL('components/', FEATURE);
  for (const name of fs.readdirSync(folder)) {
    const source = read(new URL(name, folder));
    // Never a theme of its own, whatever the page has.
    assert.doesNotMatch(source, /['" ]dark['" ]|color-scheme/, name);
    // What reads over black does not over white: it says a color for each.
    for (const [classes] of source.matchAll(/'[^'\n]*'/g))
      for (const [, kind, hue] of classes.matchAll(
        /(?<![:\w-])(text|bg)-(red|amber|emerald)-[34]00\b/g
      ))
        assert.fail(`${name}: ${kind}-${hue} is only for the dark theme`);
  }
});

test('the page only names what has the shape of an id', () => {
  assert.deepEqual(page.pageHintOf(`/dashboard/contact/${PRIYA.id}`), {
    path: `/dashboard/contact/${PRIYA.id}`,
    contactId: PRIYA.id
  });
  assert.deepEqual(page.pageHintOf('/dashboard/campaigns/new'), {
    path: '/dashboard/campaigns/new'
  });
});

test('it steps aside for a call, its wrap-up and a campaign session', () => {
  const still = {
    '@/features/calls/store/telnyx.store': { activeCall: null },
    '@/features/calls/store/call.store': { postCallPhase: false },
    '@/features/dialer/store/dialer-call.store': { state: 'idle' },
    '@/features/dialer/store/dialer-session.store': { sessionId: null }
  };
  const names = [
    'useTelnyxStore',
    'useCallStore',
    'useDialerCallStore',
    'useDialerSessionStore'
  ];
  const asideWith = (changes) => {
    const stores = Object.entries({ ...still, ...changes }).map(
      ([name, state], index) => [
        name,
        {
          [names[index]]: (select) => select(state),
          isLiveCallState: (value) => value === 'active'
        }
      ]
    );
    const { usePlace } = feature({
      'next/navigation': { usePathname: () => '/dashboard/call' },
      ...Object.fromEntries(stores)
    })('hooks/use-place');
    return usePlace().aside;
  };
  assert.equal(asideWith({}), false);
  for (const change of [
    { '@/features/calls/store/telnyx.store': { activeCall: {} } },
    { '@/features/calls/store/call.store': { postCallPhase: true } },
    { '@/features/dialer/store/dialer-call.store': { state: 'active' } },
    { '@/features/dialer/store/dialer-session.store': { sessionId: 's' } }
  ])
    assert.equal(asideWith(change), true, JSON.stringify(change));
});

// ── Times ─────────────────────────────────────────────────────────

test("times are the person's own, with the contact's clock beside them", () => {
  const zone = { locale: 'en' };
  const friday = new Date('2026-11-06T15:00:00.000Z');
  assert.equal(format.timeText(friday, zone).replace(/\s/g, ' '), '10:00 AM');
  assert.equal(format.dateText(friday, new Date(NOW), zone), 'Fri, Nov 6');
  const theirs = format.theirTime(friday, 'America/Los_Angeles', zone);
  assert.equal(theirs.time.replace(/\s/g, ' '), '7:00 AM');
  assert.equal(theirs.place, 'Los Angeles');
  // On the other side of midnight, the day is said too.
  assert.match(format.theirTime(friday, 'Asia/Tokyo', zone).time, /^Sat/);
  assert.equal(format.theirTime(friday, 'America/New_York', zone), null);
  assert.equal(format.theirTime(friday, 'Not/AZone', zone), null);
});

test('the history groups by day, also when the clocks change', () => {
  const zone = { locale: 'en' };
  // Sunday, November 1st has 25 hours in New York.
  const now = new Date('2026-11-02T14:00:00.000Z');
  const groupOf = (at) => format.historyGroup(new Date(at), now, zone);
  assert.equal(groupOf('2026-11-02T05:00:00.000Z'), 'today');
  assert.equal(groupOf('2026-11-02T04:59:00.000Z'), 'yesterday');
  assert.equal(groupOf('2026-11-01T04:00:00.000Z'), 'yesterday');
  assert.equal(groupOf('2026-11-01T03:59:00.000Z'), 'earlier');
});

// ── Words ─────────────────────────────────────────────────────────

const OURS = new URL('types.ts', FEATURE);
const THEIRS = new URL(
  'services/src/services/assistant/assistant.types.ts',
  PACKAGES
);

/** The strings a type allows, or those of its `type` when it is a card. */
function valuesOf(file, name) {
  const source = ts.createSourceFile(
    'types.ts',
    read(file),
    ts.ScriptTarget.Latest,
    true
  );
  const values = new Set();
  const collect = (node) => {
    if (ts.isStringLiteral(node)) values.add(node.text);
    else if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node))
      node.members
        .filter((member) => member.name?.getText() === 'type')
        .forEach((member) => collect(member.type));
    else ts.forEachChild(node, collect);
  };
  const visit = (node) => {
    if (
      node.name?.getText() === name &&
      (ts.isTypeAliasDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isVariableDeclaration(node))
    )
      collect(ts.isInterfaceDeclaration(node) ? node : (node.type ?? node));
    else ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(values.size, `No values for ${name}`);
  return [...values].sort();
}

test("the browser's copy of the types says what the server's says", () => {
  for (const [ours, theirs] of [
    ['StepKind', 'AssistantStepKind'],
    ['StepState', 'AssistantStepState'],
    ['DoneCard', 'AssistantDoneCard'],
    ['ApprovalCard', 'AssistantApprovalCard'],
    ['ActionState', 'AssistantActionState'],
    ['TurnEnd', 'AssistantTurnEnd'],
    ['AssistantPageId', 'ASSISTANT_PAGES']
  ])
    assert.deepEqual(valuesOf(OURS, ours), valuesOf(THEIRS, theirs), ours);
});

test('there are words for everything the server can say', () => {
  const t = useTranslations('assistant');
  const expected = [
    ...valuesOf(OURS, 'StepKind').flatMap((kind) =>
      ['now', 'done', 'failed'].map((key) => `steps.${kind}.${key}`)
    ),
    ...valuesOf(OURS, 'TurnEnd')
      .filter((end) => end !== 'stop' && end !== 'cancelled')
      .map((end) => `thread.ends.${end}`),
    ...valuesOf(OURS, 'DoneCard')
      .filter((type) => !/^(numbers|call_offer|page_offer|done)$/.test(type))
      .map((type) => `cards.titles.${type}`),
    ...valuesOf(OURS, 'ApprovalCard').flatMap((type) => [
      `approval.accept.${type}`,
      `approval.done.${type}`,
      // The server words what it has no words for here.
      ...(type === 'other'
        ? []
        : [`approval.titles.${type}`, `approval.notes.${type}`])
    ]),
    ...valuesOf(OURS, 'AssistantPageId').map((id) => `offers.pages.${id}`)
  ];
  const [, statuses] = /enum AiVoiceAgentCallStatus \{([^}]*)\}/.exec(
    read(new URL('database/prisma/schema.prisma', PACKAGES))
  );
  for (const [status] of statuses.matchAll(/^\s*[a-z_]+/gm))
    expected.push(`approval.call.status.${status.trim()}`);
  assert.deepEqual(
    expected.filter((key) => !t.has(key)),
    []
  );
});

/** Every message of a file, by its key: `steps.read_day.now`. */
const flat = (node, path = '') =>
  typeof node === 'string'
    ? [[path, node]]
    : Object.entries(node).flatMap(([key, child]) =>
        flat(child, path ? `${path}.${key}` : key)
      );

test('it says the same in every language of the dashboard', () => {
  assert.ok(LANGUAGES.length > 1);
  const english = flat(wordsIn('en', 'assistant'));
  const keys = english.map(([key]) => key).sort();
  const values = Object.fromEntries(
    [...english.join().matchAll(/\{(\w+)\}/g)].map(([, name]) => [
      name,
      `‹${name}›`
    ])
  );
  /** What a message says besides its words: whose, when, how many, in bold. */
  const saidWith = (t, key, count) =>
    t
      .markup(key, {
        ...values,
        count,
        failed: 3,
        b: (chunks) => `<b>${chunks}</b>`
      })
      .match(/‹\w+›|<\/?b>|\d+/g)
      ?.sort();

  const inEnglish = useTranslations('assistant');
  for (const locale of LANGUAGES) {
    const t = intlFor(locale).useTranslations('assistant');
    const words = flat(wordsIn(locale, 'assistant'));
    assert.deepEqual(words.map(([key]) => key).sort(), keys, locale);
    for (const [key, text] of words) {
      const name = `${locale}: ${key}`;
      // A number of them is only asked of what counts something.
      for (const count of text.includes('plural') ? [0, 1, 2, 5, 21] : [2])
        assert.deepEqual(
          saidWith(t, key, count),
          saidWith(inEnglish, key, count),
          name
        );
      // The person goes on writing right after these.
      if (/Text$/.test(key)) assert.match(text, /\S $/, name);
      else assert.equal(text, text.trim(), name);
      // Its column is this wide, and a longer word breaks in the middle.
      if (/\.rows\./.test(key) && !text.includes('{'))
        assert.ok(text.length <= 11, name);
    }
  }
});

test('dates and numbers go in the language of the words beside them', () => {
  const cardIn = (locale) =>
    show(
      ADMIN,
      'components/changes-card',
      'ChangesCard',
      { actions: [actionOf({ card: callbackCard() })] },
      { locale }
    ).text;
  assert.match(cardIn('es'), /^Devolución agendada .* vie, 6 nov a las 10:00 /);
  assert.match(cardIn('de'), /^Rückruf geplant .* Fr\., 6\. Nov\. um 10:00 /);

  const card = { calls: 12345, conversations: 1, meetings: 0, answerRate: 41 };
  const figures = (locale) =>
    show(ADMIN, 'components/answer-cards', 'NumbersCard', { card }, { locale })
      .text;
  assert.match(figures('en'), /12,345/);
  assert.match(figures('de'), /12\.345/);
});

test('every page it offers exists', () => {
  for (const path of Object.values(page.PAGE_PATHS))
    assert.ok(
      fs.existsSync(new URL(`app${path}/page.tsx`, SRC)),
      `${path} has no page`
    );
});

test('the backoffice counts its use in words, whole answers and whole days', () => {
  const usage = lib('../backoffice/lib/assistant-usage');
  assert.deepEqual(
    ['start_ai_voice_agent_call', 'add_to_dnc', 'ai voice agents'].map(
      usage.spokenName
    ),
    ['Start AI voice agent call', 'Add to DNC', 'AI voice agents']
  );
  assert.deepEqual(
    [usage.pageLabel(null), usage.toolLabel(null), usage.endLabel(null)],
    ['Unknown', 'Unknown action', 'Being written now']
  );

  // One that is still being written has not ended, well or badly.
  const ending = (end, messages) => ({
    end,
    messages,
    medianSeconds: 6.47,
    p90Seconds: 16.8
  });
  const answers = usage.answersOf([
    ending('stop', 9),
    ending('error', 1),
    ending(null, 5)
  ]);
  assert.deepEqual([answers.full, answers.ended], [9, 10]);
  assert.equal(usage.answersOf([ending(null, 5)]).medianSeconds, null);
  assert.deepEqual([6.47, 16.8, 72].map(usage.secondsLabel), [
    '6.5 s',
    '17 s',
    '1m 12s'
  ]);

  // The API's day is a date already: New York does not make it the day before.
  assert.equal(usage.dayLabel('2026-12-29'), 'Dec 29');
  assert.equal(usage.fullDayLabel('2026-12-29'), 'Dec 29, 2026');
  assert.deepEqual([0, 0.0032, 1.4624].map(usage.creditLabel), [
    '$0.00',
    '$0.0032',
    '$1.46'
  ]);

  const rows = [40, 20, 9, 5, 2].map((count) => ({
    key: `${count}`,
    label: `${count}`,
    count
  }));
  assert.deepEqual(
    usage.foldTail(rows, 2, 'Others').map((row) => [row.label, row.count]),
    [
      ['40', 40],
      ['20', 20],
      ['Others', 16]
    ]
  );
  // A tail of one says its own name in the same room.
  assert.equal(usage.foldTail(rows, 4, 'Others'), rows);
});

test('a step is said with the most it knows', () => {
  const t = useTranslations('assistant');
  const has = (key) => t.has(key);
  const step = (parts) => ({ id: 's', state: 'done', facts: {}, ...parts });
  assert.equal(
    stepKey(
      step({
        kind: 'find_contacts',
        facts: { name: 'Priya Shah', company: 'Coastal', count: 1 }
      }),
      has
    ),
    'steps.find_contacts.nameCompany'
  );
  assert.equal(
    stepKey(step({ kind: 'find_contacts', facts: { count: 0 } }), has),
    'steps.find_contacts.count'
  );
  assert.equal(
    stepKey(step({ kind: 'read_day', state: 'failed' }), has),
    'steps.read_day.failed'
  );
  // The server learned it after this page was loaded.
  assert.equal(stepKey(step({ kind: 'juggle' }), has), 'steps.read.done');
});

// ── What each person sees ─────────────────────────────────────────

const ADMIN = {
  isOrgMember: false,
  canAccessAdminFeatures: true,
  hasOrg: true
};
const MEMBER = {
  isOrgMember: true,
  canAccessAdminFeatures: false,
  hasOrg: true
};

/** What a component writes, for somebody, as plain text. */
function show(role, path, name, props, { locale = 'en', ...commands } = {}) {
  const element = React.createElement;
  const load = feature({
    'next-intl': intlFor(locale),
    'next/link': {
      __esModule: true,
      default: ({ href, children }) => element('a', { href }, children)
    },
    '@ringee/frontend-shared/lib/utils': {
      cn: (...names) => names.filter(Boolean).join(' ')
    },
    '@ringee/frontend-shared/components/ui/button': {
      Button: ({ asChild, disabled, children }) =>
        asChild ? children : element('button', { disabled }, children)
    },
    '@ringee/frontend-shared/hooks/use-org-role': { useOrgRole: () => role },
    '@/features/credit/components/credit.popover': {
      CreditPopover: ({ children }) => children
    },
    '@/features/credit/store/credit.store': {
      useCreditStore: (select) =>
        select({ hasLoaded: true, balance: 12.4, freeCallTrial: false })
    },
    '@/features/settings/store/settings-dialog.store': {
      useSettingsDialogStore: (select) => select({ openSettings() {} })
    },
    '@/features/calls/hooks/use.dial': {
      useDial: () => ({ dial() {}, dialingNumber: null, busy: false })
    }
  });
  const { CommandsProvider } = load('components/commands');
  const markup = renderToStaticMarkup(
    element(
      CommandsProvider,
      {
        value: {
          ask() {},
          fill() {},
          minimize() {},
          decide() {},
          undo() {},
          busy: new Set(),
          refusals: {},
          now: NOW,
          ...commands
        }
      },
      element(load(path)[name], props)
    )
  );
  return {
    markup,
    text: markup
      .replace(/<svg.*?<\/svg>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
  };
}

const approvalFor = (role, action) =>
  show(role, 'components/approval-card', 'ApprovalCard', {
    action,
    question: 'Have an AI agent call Priya'
  }).text;

test('an AI call shows who, from where and which agent before it is made', () => {
  const text = approvalFor(ADMIN, pending(approvalOf()));
  assert.match(text, /AI call to Priya Shah Needs your OK/);
  assert.match(text, /To \+1 305 555 0164 7:05\sAM in Los Angeles/);
  assert.match(text, /From \+1 415 555 0142/);
  assert.match(text, /Agent Demo booking Voice: Sofia/);
  assert.match(
    text,
    /A real call, paid with your credit\. \$12\.40 available\./
  );
  assert.match(text, /Cancel Start call$/);
});

test('a member is never shown an amount', () => {
  const call = approvalFor(MEMBER, pending(approvalOf()));
  assert.match(call, /paid with your organization's credit\./);
  assert.doesNotMatch(call, /\$|available/);

  const outOfCredit = (role, canAddCredit) =>
    show(role, 'components/out-of-credit', 'OutOfCredit', { canAddCredit });
  const member = outOfCredit(MEMBER, false);
  assert.match(member.text, /Ask an administrator to add some\./);
  assert.doesNotMatch(member.markup, /<button|<a\b|\$/);
  assert.match(outOfCredit(ADMIN, true).text, /Add credit$/);
});

test('a member is not offered the pages of an administrator', () => {
  const offers = (role) =>
    show(role, 'components/answer-cards', 'Offers', {
      cards: ['billing', 'numbers', 'callbacks'].map((id) => ({
        type: 'page_offer',
        page: id
      }))
    }).text;
  assert.equal(offers(MEMBER), 'Open Callbacks');
  assert.equal(offers(ADMIN), 'Open Billing Open phone numbers Open Callbacks');
});

test('the way out of a cancellation does not say cancel', () => {
  const text = approvalFor(
    ADMIN,
    pending(approvalOf({ type: 'cancel_meeting', spendsCredit: false }))
  );
  assert.match(text, /Keep it Cancel meeting$/);
});

test('an approval says what came of it', () => {
  const done = (parts, approval) =>
    approvalFor(ADMIN, actionOf({ approval: approvalOf(approval), ...parts }));
  assert.equal(
    done({ state: 'declined' }),
    'Cancelled. Priya Shah was not called.'
  );
  // Nobody answered: it expires by itself, and can be asked for again.
  assert.match(
    done({ state: 'pending', expiresAt: '2026-11-04T15:04:00.000Z' }),
    /waited too long, so nothing was done\. Ask again$/
  );
  // It may have been done: it does not say that it was not.
  assert.match(
    done({ state: 'failed', errorCode: 'interrupted' }),
    /never reported back\. Check whether it happened/
  );
  assert.match(
    done({
      agentCall: {
        callId: 'c',
        status: 'completed',
        live: false,
        outcome: 'meeting_booked',
        summary: 'Booked for Friday.'
      }
    }),
    /^The call with Priya Shah ended .*Booked for Friday\. Open Activities$/
  );
  const session = { type: 'create_session', spendsCredit: true };
  assert.equal(done({}, session), 'Call session ready');
  assert.match(
    done({ joinUrl: 'https://ringee.example/join/x' }, session),
    /https:\/\/ringee\.example\/join\/x Copy it now: it is shown only once\./
  );
});

const changesFor = (actions, commands) =>
  show(ADMIN, 'components/changes-card', 'ChangesCard', { actions }, commands)
    .text;

test('a card says who, when and why, and offers only an undo that exists', () => {
  const callback = actionOf({ card: callbackCard(), canUndo: true });
  const text = changesFor([callback]);
  assert.match(text, /^Callback scheduled Undo Who Priya Shah/);
  assert.match(
    text,
    /When Fri, Nov 6 at 10:00\sAM 7:00\sAM in Los Angeles Why Asked for pricing/
  );
  assert.doesNotMatch(changesFor([{ ...callback, canUndo: false }]), /Undo/);
  assert.equal(
    changesFor([{ ...callback, state: 'undone', canUndo: false }]),
    'Undone. The callback is gone.'
  );
  // The server refused, and says why.
  assert.match(
    changesFor([callback], { refusals: { a1: 'It already rang.' } }),
    /It already rang\./
  );
});

test('changes about several people say whose each one is', () => {
  const text = changesFor([
    actionOf({ id: 'a1', card: outcomeCard }),
    actionOf({
      id: 'a2',
      card: callbackCard({ contact: DANIEL, note: null }),
      canUndo: true
    })
  ]);
  assert.match(text, /^3 things saved/);
  assert.match(text, /Outcome \S.* Priya Shah/);
  assert.match(text, /Callback Fri, Nov 6 at 10:00\sAM Daniel Ortiz/);
  // Only one of them can be taken back, so the button is beside it.
  assert.doesNotMatch(text, /Undo all/);
  assert.match(text, /Undo/);
});

test('a stopped turn shows only what was done', () => {
  const turn = turnOf({
    end: 'cancelled',
    steps: [
      { id: 's1', kind: 'save_outcome', state: 'done', facts: {} },
      { id: 's2', kind: 'schedule_callback', state: 'skipped', facts: {} }
    ]
  });
  const { text } = show(ADMIN, 'components/thread', 'ThreadView', {
    turns: [turn]
  });
  assert.match(text, /Saved the outcome Stopped\. Only the steps above/);
  assert.doesNotMatch(text, /callback$|Try again|Scheduled/);
});

test('a turn that failed can be sent again only if it changed nothing', () => {
  const failed = (actions) =>
    show(ADMIN, 'components/thread', 'ThreadView', {
      turns: [turnOf({ end: 'error', actions })]
    }).text;
  assert.match(failed([]), /Try again$/);
  assert.doesNotMatch(
    failed([actionOf({ card: callbackCard() })]),
    /Try again/
  );
});

// ── Talking to the server ─────────────────────────────────────────

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** The hook with a server of its own, rendered again while its state moves. */
function conversation(t, routes) {
  const slots = [];
  const effects = [];
  let cursor = 0;
  let moved = false;
  const same = (a, b) =>
    !!a && !!b && a.every((value, i) => Object.is(value, b[i]));
  const slot = (create) => {
    const index = cursor++;
    return (slots[index] ??= create());
  };
  const react = {
    useState(initial) {
      const state = slot(() => ({
        value: typeof initial === 'function' ? initial() : initial
      }));
      state.set ??= (next) => {
        const value = typeof next === 'function' ? next(state.value) : next;
        moved ||= !Object.is(value, state.value);
        state.value = value;
      };
      return [state.value, state.set];
    },
    useRef: (initial) => slot(() => ({ current: initial })),
    useCallback(fn, deps) {
      const kept = slot(() => ({ fn, deps }));
      if (!same(kept.deps, deps)) Object.assign(kept, { fn, deps });
      return kept.fn;
    },
    useEffect(run, deps) {
      const kept = slot(() => ({}));
      if (same(kept.deps, deps)) return;
      kept.deps = deps;
      effects.push(() => {
        kept.leave?.();
        kept.leave = run();
      });
    }
  };

  const calls = [];
  const ask = (method) => async (path, body) => {
    calls.push(`${method} ${path}`);
    const route = routes[`${method} ${path}`];
    assert.ok(route, `Nothing answers ${method} ${path}`);
    return route(body);
  };
  const api = { get: ask('GET'), post: ask('POST') };
  const credit = {
    hasLoaded: true,
    balance: 5,
    setBalance: (value) => (credit.balance = value),
    fetchBalance: async () => {}
  };
  const stream = {};
  const ranOut = mock.fn();
  const { useConversation } = feature({
    react,
    '@ringee/frontend-shared/hooks/use.api': { useApi: () => api },
    '@ringee/frontend-shared/lib/api': { ApiError },
    '@/features/ai/hooks/use-ai-stream': {
      useAiStream: (id, onEvent, options) =>
        Object.assign(stream, { id, onEvent, ...options })
    },
    '@/features/credit/store/credit.store': {
      useCreditStore: { getState: () => credit }
    }
  })('hooks/use-conversation');

  let talk;
  const render = () => {
    do {
      moved = false;
      cursor = 0;
      talk = useConversation('user:org', ranOut);
      while (effects.length) effects.shift()();
    } while (moved);
  };
  render();
  t.after(() => slots.forEach((kept) => kept.leave?.()));
  /** Everything that can happen now, happens. */
  const settle = async () => {
    for (let quiet = 0; quiet < 3; quiet++) {
      await new Promise(setImmediate);
      if (moved) quiet = 0;
      render();
    }
    return talk;
  };
  return { settle, calls, credit, stream, ranOut, now: () => talk };
}

const PAGE = { path: '/dashboard/call' };
const CONVERSATION = {
  id: 'c1',
  title: null,
  topic: 'other',
  lastMessageAt: '2026-11-04T15:00:00.000Z'
};
const sent = (turn = {}) => ({
  conversation: CONVERSATION,
  turn: turnOf(turn),
  ticket: 'ticket-1'
});
const POST = 'POST /assistant/messages';
const THREAD = 'GET /assistant/conversations/c1';
const STOP = 'POST /assistant/conversations/c1/stop';

test('a message shows at once and is heard with the ticket it came with', async (t) => {
  let answer;
  const { settle, stream, now } = conversation(t, {
    [POST]: () => new Promise((resolve) => (answer = resolve))
  });
  const sending = now().send('  Talked to Priya  ', PAGE);
  let talk = await settle();
  assert.equal(talk.turns[0].text, 'Talked to Priya');
  assert.equal(talk.working, true);
  // The server does not know it yet: there is nothing to listen to.
  assert.equal(stream.id, null);

  answer(sent());
  talk = await settle();
  assert.equal(await sending, true);
  assert.deepEqual(
    talk.turns.map((turn) => turn.id),
    ['t1']
  );
  assert.equal(stream.id, 'c1');
  assert.equal(stream.takeTicket(), 'ticket-1');
  assert.equal(stream.takeTicket(), null);
});

test('without credit nothing stays on screen and nothing is lost', async (t) => {
  const { settle, ranOut, now } = conversation(t, {
    [POST]: () => {
      throw new ApiError('Payment required', 402);
    }
  });
  const sending = now().send('How am I doing?', PAGE);
  const talk = await settle();
  assert.equal(await sending, false);
  assert.deepEqual(talk.turns, []);
  assert.equal(talk.problem, null);
  assert.equal(ranOut.mock.callCount(), 1);
});

test('what a reply cost comes off the balance on screen', async (t) => {
  const { settle, stream, credit, now } = conversation(t, {
    [POST]: () => sent()
  });
  void now().send('How am I doing?', PAGE);
  await settle();
  stream.onEvent({ type: 'usage', costCredits: 0.25 });
  assert.equal(credit.balance, 4.75);
  stream.onEvent({ type: 'usage', costCredits: 9 });
  assert.equal(credit.balance, 0);
});

test('a message sent while another is answered takes over', async (t) => {
  let turns = 0;
  const { settle, calls, now } = conversation(t, {
    [POST]: () => sent({ id: `t${++turns}`, text: `Message ${turns}` }),
    [STOP]: () => ({})
  });
  void now().send('Message 1', PAGE);
  await settle();
  void now().send('Message 2', PAGE);
  const talk = await settle();
  assert.deepEqual(calls, [POST, STOP, POST]);
  assert.deepEqual(
    talk.turns.map((turn) => [turn.id, turn.end]),
    [
      ['t1', 'cancelled'],
      ['t2', null]
    ]
  );
});

test('stop pressed before the server answered stops it as soon as it does', async (t) => {
  let answer;
  const { settle, calls, now } = conversation(t, {
    [POST]: () => new Promise((resolve) => (answer = resolve)),
    [STOP]: () => ({}),
    [THREAD]: () => ({
      conversation: CONVERSATION,
      turns: [turnOf({ end: 'cancelled' })]
    })
  });
  void now().send('Message 1', PAGE);
  await settle();
  void now().stop();
  assert.equal((await settle()).stopping, true);
  answer(sent());
  const talk = await settle();
  assert.deepEqual(calls, [POST, STOP, THREAD]);
  assert.equal(talk.working, false);
  assert.equal(talk.stopping, false);
});

test('a conversation that was left does not come back', async (t) => {
  let answer;
  const { settle, now } = conversation(t, {
    [THREAD]: () => new Promise((resolve) => (answer = resolve))
  });
  void now().open('c1');
  assert.equal((await settle()).loading, true);
  now().startNew();
  answer({ conversation: CONVERSATION, turns: [turnOf({ end: 'stop' })] });
  const talk = await settle();
  assert.deepEqual(talk.turns, []);
  assert.equal(talk.conversation, null);
  assert.equal(talk.loading, false);
});

test('an approval whose answer was lost is read again before saying it failed', async (t) => {
  const waiting = pending(approvalOf({ type: 'delete_contact' }));
  let stands = { ...waiting, state: 'done' };
  const { settle, now } = conversation(t, {
    [THREAD]: () => ({
      conversation: CONVERSATION,
      turns: [turnOf({ end: 'stop', actions: [waiting] })]
    }),
    'POST /assistant/conversations/c1/actions/a1/decision': () => {
      throw new TypeError('Failed to fetch');
    },
    'GET /assistant/conversations/c1/actions/a1': () => stands
  });
  void now().open('c1');
  await settle();
  void now().decide('a1', true);
  let talk = await settle();
  assert.equal(talk.turns[0].actions[0].state, 'done');
  assert.deepEqual(talk.refusals, {});

  // And when it did not happen, it says so and it can be tried again.
  stands = waiting;
  void talk.open('c1');
  talk = await settle();
  void talk.decide('a1', true);
  talk = await settle();
  assert.equal(talk.turns[0].actions[0].state, 'pending');
  assert.deepEqual(talk.refusals, { a1: null });
  assert.equal(talk.busy.size, 0);
});
