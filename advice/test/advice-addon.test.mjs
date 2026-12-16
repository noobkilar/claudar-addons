import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { usageAdvice } from '../web/lib.js';

const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));
const k = (n) => `${Math.round(n / 1000)}k`;

test('advice: one line per costly habit, with its number', () => {
  const advice = usageAdvice({ contextPercent: 72, contextTokens: 720_000, days: 3, hitRatio: 0.6, ttl: '5m', biggest: [{ tokens: 40_000, cause: { kind: 'tool', name: 'Bash', label: 'npm test' } }] }, k);
  assert.equal(advice.length, 4);
  assert.match(advice[0], /72 %.*720k/);
  assert.match(advice[1], /3 jours/);
  assert.match(advice[2], /Bash \(npm test\).*40k/);
  assert.match(advice[3], /60 %.*5 min/);
});

test('advice: nothing to say when the session is light and the cache is read', () => {
  assert.deepEqual(usageAdvice({ contextPercent: 10, contextTokens: 20_000, days: 1, hitRatio: 0.99, ttl: '1h', biggest: [] }, k), []);
});

test('advice: the cache line names the one hour ttl', () => {
  assert.match(usageAdvice({ contextPercent: 0, contextTokens: 0, days: 1, hitRatio: 0.5, ttl: '1h' }, k)[0], /1 h/);
});

test('the manifest names a session panel and ships its dictionary', () => {
  assert.equal(manifest.id, 'advice');
  assert.equal(manifest.scope, 'session');
  const dict = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  assert.ok(Object.keys(dict).length > 3);
});
