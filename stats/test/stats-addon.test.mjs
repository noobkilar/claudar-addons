import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contextBreakdownOf, compactGainOf, shareOf, percentText } from '../web/lib.js';

const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));

const report = {
  window: 1_000_000, model: 'claude-opus-5-5', contextThen: 119_000,
  categories: [
    { name: 'System prompt', tokens: 8_000 }, { name: 'Messages', tokens: 60_000 }, { name: 'Skills', tokens: 12_000 },
    { name: 'MCP tools (deferred)', tokens: 40_000, isDeferred: true }, { name: 'Autocompact buffer', tokens: 33_000 }, { name: 'Free space', tokens: 800_000 },
  ],
  tables: { 'Memory Files': { rows: [{}, {}], rest: { count: 1, tokens: 10 } }, Skills: { rows: [{}] } },
};

test('the last /context is brought to now: Messages carries what was added, free space shrinks by as much', () => {
  const then = contextBreakdownOf(report, 119_000);
  const now = contextBreakdownOf(report, 219_000);
  const messages = (b) => b.rows.find((r) => r.key === 'Messages').tokens;
  const free = (b) => b.rows.find((r) => r.key === 'Free space').tokens;
  assert.equal(then.isAdjusted, false);
  assert.equal(now.isAdjusted, true);
  assert.equal(messages(now) - messages(then), 100_000);
  assert.equal(free(then) - free(now), 100_000);
  assert.equal(now.rows[0].key, 'Messages');
  assert.deepEqual(now.rows.slice(-2).map((r) => r.key), ['Autocompact buffer', 'Free space']);
  assert.equal(now.deferred.length, 1);
  assert.deepEqual([now.counts.memoryFiles, now.counts.skills, now.counts.agents], [3, 1, null]);
  assert.equal(contextBreakdownOf(null), null);
});

test('what a compaction would free: the context less the last floor, or less the base and a summary', () => {
  assert.equal(compactGainOf({ contextTokens: 157_000, baseContext: 140_000, floorAfterCompact: null }), 2_000);
  assert.equal(compactGainOf({ contextTokens: 260_000, baseContext: 120_000, floorAfterCompact: 230_000 }), 30_000);
  assert.equal(compactGainOf({ contextTokens: 100_000, baseContext: null }), null);
  assert.equal(compactGainOf({ contextTokens: 130_000, baseContext: 120_000 }), 0);
});

test('the share of a limit is capped at 100 and written with a comma under 1 %', () => {
  assert.equal(shareOf(null), null);
  assert.equal(shareOf({ percent: 140 }), 100);
  assert.equal(percentText(null), '—');
  assert.equal(percentText(0.46), '0,5 %');
  assert.equal(percentText(12.4), '12 %');
});

test('the manifest names a session panel and ships its dictionary', () => {
  assert.equal(manifest.id, 'stats');
  assert.equal(manifest.scope, 'session');
  const dict = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  assert.ok(Object.keys(dict).length > 20);
});
