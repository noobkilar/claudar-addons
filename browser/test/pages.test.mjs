import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { host } from '../../effects/test/host.mjs';
import { resolvePage, createPages, slotOfCwd } from '../pages.mjs';

const { framingOf, isLocalPage } = await import(host('server/framing.mjs'));

const browser = { base: 'http://localhost:8087', storybook: 'http://localhost:6006' };

test('path resolves on the base', () => {
  assert.equal(resolvePage('/employees/list', { cwd: '/x', browser }), 'http://localhost:8087/employees/list');
  assert.equal(resolvePage('employees/list', { cwd: '/x', browser }), 'http://localhost:8087/employees/list');
  assert.equal(resolvePage('https://example.test/a', { cwd: '/x', browser }), 'https://example.test/a');
  assert.equal(resolvePage('/employees', { cwd: '/w/spa/src', browser, slotOf: () => ({ ports: { spa: 8097 } }) }), 'http://localhost:8097/employees');
  assert.equal(resolvePage('/employees', { cwd: '/w/api', browser, slotOf: () => ({ ports: { api: 8093 } }) }), 'http://localhost:8087/employees');
  assert.throws(() => resolvePage('/a', { cwd: '/x', browser: null }), /browser\.base/);
  assert.throws(() => resolvePage('javascript:alert(1)', { cwd: '/x', browser }), /http/);
});

test('story id resolves on storybook', () => {
  assert.equal(resolvePage('story:components-fbutton--primary', { cwd: '/x', browser }), 'http://localhost:6006/?path=/story/components-fbutton--primary');
  assert.throws(() => resolvePage('story:a', { cwd: '/x', browser: { base: 'http://l' } }), /storybook/);
});

test('a slot is found by the worktree the cwd is in', () => {
  const dir = mkdtempSync(join(tmpdir(), 'slots-'));
  mkdirSync(join(dir, 'ABC-1'));
  writeFileSync(join(dir, 'ABC-1', 'slot.json'), JSON.stringify({ slot: 2, ports: { spa: 8097 }, worktrees: { spa: '/w/.slots/ABC-1/spa' } }));
  assert.equal(slotOfCwd('/w/.slots/ABC-1/spa/src', dir).ports.spa, 8097);
  assert.equal(slotOfCwd('/w/.slots/ABC-1/spa-other', dir), null);
  assert.equal(slotOfCwd('/w/spa', join(dir, 'missing')), null);
});

test('store keeps the last 50', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'pages-'));
  const events = [];
  const fetchImpl = async (url) => ({ headers: new Headers(url.includes('deny') ? { 'x-frame-options': 'DENY' } : {}) });
  const pages = createPages({ stateDir, broadcast: (name, data) => events.push([name, data]), fetchImpl, browserOf: () => browser, framingOf, isLocalPage });
  const sid = '11111111-2222-3333-4444-555555555555';
  for (let i = 0; i < 52; i++) await pages.open({ sessionId: sid, target: `/p/${i}`, cwd: '/x' });
  const { page } = await pages.open({ sessionId: sid, target: 'http://localhost:9/deny', title: 'Refus', note: 'en bas', cwd: '/x' });
  assert.equal(page.isFramable, false);
  assert.equal(page.title, 'Refus');
  assert.equal(page.note, 'en bas');
  const list = pages.list(sid);
  assert.equal(list.length, 50);
  assert.equal(list[0].url, 'http://localhost:9/deny');
  assert.equal(list[1].url, 'http://localhost:8087/p/51');
  assert.equal(list[0].isFramable, false);
  assert.equal(list[1].isFramable, true);
  assert.deepEqual(events.at(-1), ['pages', { sessionId: sid, page }]);
  const down = createPages({ stateDir, broadcast: () => {}, fetchImpl: async () => { throw new Error('ECONNREFUSED'); }, browserOf: () => browser, framingOf, isLocalPage });
  assert.equal((await down.open({ sessionId: sid, target: '/off', cwd: '/x' })).page.isFramable, true);
});

test('a page off localhost is never framable, Claudar\'s own frame-src refuses it', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'pages-'));
  const pages = createPages({ stateDir, broadcast: () => {}, fetchImpl: async () => ({ headers: new Headers() }), browserOf: () => browser, framingOf, isLocalPage });
  const sid = '11111111-2222-3333-4444-555555555555';
  assert.equal((await pages.open({ sessionId: sid, target: 'https://test1.example/a', cwd: '/x' })).page.isFramable, false);
  assert.equal((await pages.open({ sessionId: sid, target: 'http://localhost:6006/', cwd: '/x' })).page.isFramable, true);
});
