import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..'
);
const require = createRequire(import.meta.url);
const english = JSON.parse(
  fs.readFileSync(
    path.join(root, 'apps/frontend/src/i18n/locales/en/campaigns.json'),
    'utf8'
  )
);

// Execute the actual form functions and handlers with persistent React hook
// state. UI primitives remain elements so their labels/associations and payload
// behavior can be inspected without a signed-in backend or real phone line.
function formFixture(filename, exportName, props) {
  let cursor = 0;
  const states = [];
  const writes = [];
  const primitives = new Map();
  const primitive = (name) => {
    if (!primitives.has(name)) primitives.set(name, function Primitive() {});
    return primitives.get(name);
  };
  const api = {
    post: async (url, body) => {
      writes.push({ url, body });
      return { id: 'new-campaign' };
    },
    patch: async (url, body) => {
      writes.push({ url, body });
    },
    get: async () => []
  };
  const imports = (id) => {
    if (id === 'react')
      return {
        useEffect: () => {},
        useState: (initial) => {
          const index = cursor++;
          if (!(index in states))
            states[index] = typeof initial === 'function' ? initial() : initial;
          return [
            states[index],
            (next) => {
              states[index] =
                typeof next === 'function' ? next(states[index]) : next;
            }
          ];
        }
      };
    if (id === 'react/jsx-runtime') return require(id);
    if (id === 'next/navigation')
      return { useRouter: () => ({ push: () => {}, refresh: () => {} }) };
    if (id.endsWith('/hooks/use.api')) return { useApi: () => api };
    if (id === 'next-intl')
      return {
        useTranslations: (namespace) => (key) => {
          if (namespace !== 'campaigns') return key;
          return (
            key.split('.').reduce((value, part) => value?.[part], english) ??
            key
          );
        }
      };
    if (id === 'sonner')
      return { toast: { success: () => {}, error: () => {} } };
    if (id.includes('number-rotation'))
      return { useRotationEnabled: () => false };
    return new Proxy({}, { get: (_target, name) => primitive(String(name)) });
  };
  const source = fs.readFileSync(
    path.join(
      root,
      `apps/frontend/src/features/campaigns/components/${filename}`
    ),
    'utf8'
  );
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022
    }
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', js)(
    imports,
    module,
    module.exports
  );
  const render = () => {
    cursor = 0;
    return module.exports[exportName](props);
  };
  const nodes = (tree) => {
    if (Array.isArray(tree)) return tree.flatMap(nodes);
    if (!tree || typeof tree !== 'object' || !tree.props) return [];
    return [tree, ...nodes(tree.props.children)];
  };
  const checkbox = (tree) => {
    const found = nodes(tree).filter(
      (node) => node.type === primitive('Checkbox')
    );
    assert.equal(
      found.length,
      1,
      'only the optional schedule checkbox is added'
    );
    return found[0];
  };
  const checkLabels = (tree) => {
    const field = checkbox(tree);
    assert.ok(
      nodes(tree).some(
        (node) =>
          node.props.htmlFor === field.props.id &&
          node.props.children === english.schedule.respectLeadTimezone
      )
    );
    assert.ok(
      nodes(tree).some(
        (node) =>
          node.props.id === field.props['aria-describedby'] &&
          Array.isArray(node.props.children) &&
          node.props.children.includes(
            english.schedule.respectLeadTimezoneDescription
          )
      )
    );
    const scheduleCard = nodes(tree).find(
      (node) =>
        node.type === primitive('Card') &&
        nodes(node).some(
          (child) => child.props.children === english.schedule.title
        )
    );
    assert.ok(
      scheduleCard && nodes(scheduleCard).includes(field),
      'the checkbox stays in Calling Schedule'
    );
  };
  return { render, nodes, checkbox, checkLabels, writes };
}

test('creation defaults to unchecked and submits the optional boolean with the existing schedule', async () => {
  const f = formFixture('campaign-create-form.tsx', 'CampaignCreateForm');
  let tree = f.render();
  f.checkLabels(tree);
  assert.equal(f.checkbox(tree).props.checked, false);
  const name = f.nodes(tree).find((node) => node.props.id === 'name');
  name.props.onChange({ target: { value: 'Local schedule' } });
  f.checkbox(tree).props.onCheckedChange(true);
  tree = f.render();
  assert.equal(f.checkbox(tree).props.checked, true);
  await tree.props.onSubmit({ preventDefault() {} });
  assert.equal(f.writes[0].body.respectLeadTimezone, true);
  assert.equal(f.writes[0].body.timezone, 'America/New_York');
  assert.equal(f.writes[0].body.workStartMin, 480);
  assert.equal(f.writes[0].body.workEndMin, 1260);
  assert.deepEqual(f.writes[0].body.workDays, [0, 1, 2, 3, 4, 5, 6]);
});

test('editing round trips enabled and unchecked values without changing the campaign schedule', async () => {
  const campaign = {
    id: 'campaign',
    name: 'Local',
    description: null,
    dialerMode: 'preview',
    maxAttempts: 3,
    timezone: 'America/New_York',
    workStartMin: 540,
    workEndMin: 1020,
    workDays: [1, 2, 3, 4, 5],
    wrapUpTimeSec: 30,
    retryDelayMin: 60,
    status: 'paused',
    respectLeadTimezone: true
  };
  const f = formFixture('campaign-settings-tab.tsx', 'CampaignSettingsTab', {
    campaign,
    onUpdated() {}
  });
  let tree = f.render();
  f.checkLabels(tree);
  assert.equal(f.checkbox(tree).props.checked, true);
  f.checkbox(tree).props.onCheckedChange(false);
  tree = f.render();
  const save = f
    .nodes(tree)
    .find(
      (node) =>
        Array.isArray(node.props.children) &&
        node.props.children.includes(english.settings.save)
    );
  assert.ok(save);
  await save.props.onClick();
  assert.equal(f.writes[0].body.respectLeadTimezone, false);
  assert.equal(f.writes[0].body.timezone, campaign.timezone);
  assert.deepEqual(f.writes[0].body.workDays, campaign.workDays);
  assert.equal(f.writes[0].body.workStartMin, campaign.workStartMin);
  assert.equal(f.writes[0].body.workEndMin, campaign.workEndMin);
  const legacy = formFixture(
    'campaign-settings-tab.tsx',
    'CampaignSettingsTab',
    {
      campaign: { ...campaign, respectLeadTimezone: undefined },
      onUpdated() {}
    }
  );
  assert.equal(legacy.checkbox(legacy.render()).props.checked, false);
});

test('every base locale has the checkbox, schedule summary and all deferral reasons', () => {
  for (const locale of ['en', 'es', 'fr', 'pt', 'de', 'it', 'nl']) {
    const messages = JSON.parse(
      fs.readFileSync(
        path.join(
          root,
          `apps/frontend/src/i18n/locales/${locale}/campaigns.json`
        ),
        'utf8'
      )
    );
    assert.ok(messages.schedule.respectLeadTimezone);
    assert.ok(messages.schedule.respectLeadTimezoneDescription);
    assert.ok(messages.schedule.timezoneEstimateNote);
    assert.ok(messages.detail.config.leadLocalTimezone);
    assert.deepEqual(
      Object.keys(messages.schedule.deferred).sort(),
      Object.keys(english.schedule.deferred).sort()
    );
  }
  assert.equal(
    english.schedule.respectLeadTimezone,
    "Respect lead's local time zone"
  );
  assert.equal(
    english.schedule.respectLeadTimezoneDescription,
    "Automatically apply the campaign's calling schedule based on each lead's local time zone, detected from their phone number."
  );
});
