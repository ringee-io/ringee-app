import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sitemap from '../src/app/sitemap';

const catalog = resolve(
  __dirname,
  '../../../packages/platform/src/analytics/public-landing-paths.generated.ts'
);
const paths = [
  ...new Set(sitemap().map(({ url }) => new URL(url).pathname))
].sort();
const lines = paths.map((path) => `  ${JSON.stringify(path)},`);
const snapshot = [
  '// Generated from the frontend sitemap by analytics:sync-paths.',
  'export default [',
  ...lines,
  '];',
  ''
].join('\n');

if (process.argv.includes('--write')) {
  writeFileSync(catalog, snapshot);
} else {
  assert.equal(
    readFileSync(catalog, 'utf8'),
    snapshot,
    'The landing path catalog is out of sync. Run pnpm --filter ./apps/frontend run analytics:sync-paths.'
  );
}
