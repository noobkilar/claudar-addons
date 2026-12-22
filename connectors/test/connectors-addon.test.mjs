import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countConnected, splitConnectors, STATE_LABEL } from '../web/lib.js';
import register from '../web.js';

const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));
const controls = { connectors: [{ name: 'a', state: 'connected', tools: 3 }, { name: 'b', state: 'failed' }, { name: 'c', state: 'signin' }, { name: 'd', state: 'connected' }] };

test('connectors: only the connected ones are counted', () => {
  assert.equal(countConnected(controls), 2);
  assert.equal(countConnected(null), 0);
});

test('connectors: sign-in-only ones are split from the active ones, failures stay active', () => {
  const { active, signin } = splitConnectors(controls);
  assert.deepEqual(active.map((x) => x.name), ['a', 'b', 'd']);
  assert.deepEqual(signin.map((x) => x.name), ['c']);
  assert.deepEqual(splitConnectors(undefined), { active: [], signin: [] });
});

test('connectors: every state has a label', () => {
  for (const state of ['connected', 'failed', 'pending', 'signin']) assert.ok(STATE_LABEL[state], state);
});

test('the manifest names a session panel and ships its dictionary', () => {
  assert.equal(manifest.id, 'connectors');
  assert.equal(manifest.scope, 'session');
  const dict = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  assert.ok(Object.keys(dict).length > 3);
});

const el = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat() });
const textOf = (n) => (typeof n === 'string' ? n : (n?.children ?? []).map(textOf).join(''));

test('one folded connector reads in the singular', () => {
  const folded = (n) => register({ el, on: () => {}, controls: () => ({ connectors: Array.from({ length: n }, (_, i) => ({ name: `c${i}`, state: 'signin' })) }) }).render();
  assert.match(textOf(folded(1)), /1 autre connecteur claude\.ai, non connecté(?!s)/);
  assert.match(textOf(folded(2)), /2 autres connecteurs claude\.ai, non connectés/);
});
