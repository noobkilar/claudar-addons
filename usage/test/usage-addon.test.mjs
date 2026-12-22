import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activate } from '../server.mjs';

const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));

function serve(overrides = {}) {
  const calls = [];
  const claudar = {
    ccusage: { state: () => ({ today: { cost: 1.5 } }), refresh: async (options) => { calls.push(['refresh', options]); return null; } },
    worktrees: async (options) => { calls.push(['worktrees', options]); return { rows: [] }; },
    ...overrides,
  };
  return { routes: activate(claudar).routes, calls };
}

test('the figures and the worktrees are the ones Claudar reads', async () => {
  const { routes, calls } = serve();
  assert.deepEqual(await routes['GET /ccusage'](), { json: { today: { cost: 1.5 } } });
  assert.deepEqual(await routes['GET /worktrees']({ url: new URL('http://x/worktrees?force=1') }), { json: { rows: [] } });
  await routes['GET /worktrees']({ url: new URL('http://x/worktrees') });
  assert.deepEqual(calls, [['worktrees', { force: true }], ['worktrees', { force: false }]]);
});

test('recomputing forces a read and answers with the state when it returns nothing', async () => {
  const { routes, calls } = serve();
  assert.deepEqual(await routes['POST /ccusage/refresh'](), { json: { today: { cost: 1.5 } } });
  assert.deepEqual(calls, [['refresh', { force: true }]]);
});

test('the manifest names a global panel that needs ccusage and ships its dictionary', () => {
  assert.deepEqual([manifest.id, manifest.scope, manifest.needs, manifest.i18n], ['usage', 'global', ['ccusage'], 'web/i18n.en.json']);
  const own = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  for (const [fr, en] of Object.entries(own)) assert.equal((fr.match(/\{\}/g) ?? []).length, (en.match(/\{-?\}/g) ?? []).length, fr);
});
