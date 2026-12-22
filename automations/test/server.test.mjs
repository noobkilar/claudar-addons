import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activate } from '../server.mjs';

function setup(saved = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'auto-'));
  const calls = [];
  const claudar = {
    dataDir,
    savedState: (key) => saved[key],
    lastReply: () => 'MR opened.',
    isClosing: () => false,
    core: { repoNameOf: () => null },
    session: () => ({ cwd: '/work/app' }),
    start: async (o) => { calls.push(['start', o]); return { pane: 'p9' }; },
    prompt: async (pane, text) => { calls.push(['prompt', pane, text]); },
    notify: async (o) => { calls.push(['notify', o]); },
    broadcast: (event, data) => calls.push(['broadcast', event, data.ok]),
    repos: () => ['app', 'qa'],
  };
  return { mod: activate(claudar), calls, dataDir };
}
const row = (status) => ({ pane: 'p1', sessionId: 's1', title: 'Saved filters', cwd: '/work/app', status, subject: null });
const rule = { name: 'ping', when: { event: 'turn_end', sessionId: 's1' }, then: [{ action: 'notify', text: 'done' }] };

test('rules are kept in the addon folder and a saved rule fires on a turn end', async (t) => {
  const { mod, calls, dataDir } = setup();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const saved = await mod.routes['POST /rules']({ body: rule });
  assert.equal(saved.json.name, 'ping');
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'automations.json'), 'utf8')).rules.length, 1);
  await mod.hooks.rows([row('working')]);
  await mod.hooks.rows([row('idle')]);
  assert.deepEqual(calls.filter((c) => c[0] === 'notify'), [['notify', { title: 'Saved filters', text: 'done' }]]);
  assert.deepEqual(calls.at(-1), ['broadcast', 'fired', true]);
});

test('a refused rule answers 400 with its message', async (t) => {
  const { mod, dataDir } = setup();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const refused = await mod.routes['POST /rules']({ body: { when: { event: 'turn_end' }, then: [{ action: 'prompt', prompt: 'x' }] } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.message, /needs a session|a st/);
});

test('a first run takes over what Claudar saved, and /clear moves a rule to the new session', async (t) => {
  const { mod, dataDir } = setup({ automations: [{ id: 'aaaaaaaa', name: 'old', isEnabled: true, when: { event: 'turn_end', sessionId: 's1' }, then: [{ action: 'notify', text: 'x' }] }] });
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  assert.equal((await mod.routes['GET /rules']()).json.rules[0].name, 'old');
  mod.hooks.cleared({ from: ['s1'], to: 's2' });
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'automations.json'), 'utf8')).rules[0].when.sessionId, 's2');
});

test('a close rule lists its prompt in the close check and the rest runs once the tab is closed', async (t) => {
  const { mod, calls, dataDir } = setup();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  await mod.routes['POST /rules']({ body: { name: 'wrap', when: { event: 'session_closed', sessionId: 's1' }, then: [{ action: 'prompt', prompt: 'Update the ticket' }, { action: 'notify', text: 'closed' }] } });
  assert.deepEqual(mod.hooks.closeCheck(row('idle')), ['Update the ticket']);
  await mod.hooks.closed(row('idle'));
  assert.deepEqual(calls.filter((c) => c[0] === 'notify').length, 1);
});

test('the manifest carries its dictionary and the repos route lists the folders', async (t) => {
  const { mod, dataDir } = setup();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  assert.deepEqual((await mod.routes['GET /repos']()).json, { repos: ['app', 'qa'] });
  const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));
  assert.deepEqual([manifest.id, manifest.i18n], ['automations', 'web/i18n.en.json']);
});
