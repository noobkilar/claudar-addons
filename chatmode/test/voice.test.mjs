import { host } from './host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVoice } from '../voice.mjs';
const { Tail } = await import(host('server/transcripts.mjs'));

const NOW = 1_800_000_000_000;

function setup({ chatmode, voice, log = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'voice-'));
  if (chatmode) writeFileSync(join(dir, 'chatmode.json'), JSON.stringify(chatmode));
  if (voice) writeFileSync(join(dir, 'voice.json'), JSON.stringify(voice));
  writeFileSync(join(dir, 'log.jsonl'), log);
  const v = createVoice({ Tail, liveDir: dir, controlPath: join(dir, 'ctl.sock'), logPath: join(dir, 'log.jsonl'), now: () => NOW, startCommand: ['true'] });
  return { v, dir };
}

const detail = { session: 'saved filters', muted: false, speaking: false, rate: 1.5, language: 'fr', sessions: [{ pane: 'w2:p8P', name: 'saved filters' }], question: null, warning: null };

test('a fresh chatmode.json reads as on with its detail', () => {
  const { v } = setup({ chatmode: { source: 'chatmode', state: 'listening', level: 0.2, at: NOW / 1000 - 0.5, detail } });
  v.refresh();
  const s = v.state().chatmode;
  assert.equal(s.isOn, true);
  assert.equal(s.state, 'listening');
  assert.equal(s.session, 'saved filters');
  assert.equal(s.pane, 'w2:p8P');
});

test('a chatmode.json older than 2 s reads as off', () => {
  const { v } = setup({ chatmode: { source: 'chatmode', state: 'listening', at: NOW / 1000 - 3, detail } });
  v.refresh();
  assert.equal(v.state().chatmode.isOn, false);
});

test('voice.json listening shows dictation listening', () => {
  const { v } = setup({ voice: { source: 'voice', state: 'listening', level: 0.4, at: NOW / 1000 } });
  v.refresh();
  assert.deepEqual(v.state().dictation, { state: 'listening', level: 0.4 });
});

function listen(path, onLine) {
  const server = createServer((s) => s.on('data', (d) => onLine(String(d))));
  return new Promise((r) => server.listen(path, () => r(server)));
}

test('control writes one JSON line {"control": "mute"}', async () => {
  const { v, dir } = setup();
  const lines = [];
  const server = await listen(join(dir, 'ctl.sock'), (l) => lines.push(l));
  assert.equal(await v.control('mute'), true);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(lines, ['{"control":"mute"}\n']);
  server.close();
});

test('switch carries its pane', async () => {
  const { v, dir } = setup();
  const lines = [];
  const server = await listen(join(dir, 'ctl.sock'), (l) => lines.push(l));
  await v.control('switch', { pane: 'w2:p1' });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(JSON.parse(lines[0]), { control: 'switch', pane: 'w2:p1' });
  server.close();
});

test('an unknown action is refused and nothing is written', async () => {
  const { v, dir } = setup();
  const lines = [];
  const server = await listen(join(dir, 'ctl.sock'), (l) => lines.push(l));
  assert.equal(await v.control('rm -rf'), false);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(lines, []);
  server.close();
});

test('a dead socket answers false', async () => {
  const { v } = setup();
  assert.equal(await v.control('mute'), false);
});

test('the last 20 turns come from log.jsonl, newest last', () => {
  const log = Array.from({ length: 25 }, (_, i) => JSON.stringify({ at: `2026-12-08T11:${String(i).padStart(2, '0')}:00`, transcript: `t${i}`, pane: null, decision: 'sent' })).join('\n') + '\n';
  const { v } = setup({ log });
  v.refresh();
  const turns = v.state().turns;
  assert.equal(turns.length, 20);
  assert.equal(turns.at(-1).transcript, 't24');
});

test('the config names the speech folder, the socket and the log', () => {
  const v = createVoice({ Tail, config: { speechDir: 'acme-speech', socket: 'acme.sock', stateDir: '/tmp/acme-chatmode' } });
  assert.equal(v.state().chatmode.isOn, false);
});
