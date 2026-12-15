import { host } from './host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { Tail } = await import(host('server/transcripts.mjs'));
const runtime = mkdtempSync(join(tmpdir(), 'chatmode-'));
process.env.XDG_RUNTIME_DIR = runtime;
const { activate } = await import('../server.mjs');

const rows = [{ sessionId: 's1', pane: 'w1:p1' }, { sessionId: 's2', pane: 'w1:p2' }];
const detail = { session: 'one', sessions: [{ pane: 'w1:p1', name: 'one' }, { pane: 'w1:p2', name: 'two' }] };
const live = (dir) => mkdirSync(join(runtime, dir, 'live'), { recursive: true });
const publish = (dir, pane) => writeFileSync(join(runtime, dir, 'live', 'chatmode.json'), JSON.stringify({ source: 'chatmode', state: 'listening', at: Date.now() / 1000, detail: { ...detail, session: pane === 'w1:p1' ? 'one' : 'two' } }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (path, onLine) => new Promise((r) => { const s = createServer((c) => c.on('data', (d) => onLine(String(d)))); s.listen(path, () => r(s)); });

test('the session chatmode talks to is followed in the page, once', async () => {
  live('speech-a');
  const events = [];
  const made = activate({ core: { Tail }, config: { speechDir: 'speech-a', socket: 'a.sock', stateDir: runtime }, rows: () => rows, broadcast: (event, data) => events.push([event, data]) });
  publish('speech-a', 'w1:p1');
  await wait(700);
  assert.deepEqual(events.filter(([e]) => e === 'follow'), [['follow', { sessionId: 's1' }]]);
  made.stop();
});

test('selecting a session in the page switches chatmode to its pane, and only when it is on and elsewhere', async () => {
  live('speech-b');
  const lines = [];
  const server = await listen(join(runtime, 'b.sock'), (l) => lines.push(l));
  const made = activate({ core: { Tail }, config: { speechDir: 'speech-b', socket: 'b.sock', stateDir: runtime }, rows: () => rows, broadcast: () => {} });
  const select = (sessionId) => made.routes['POST /select']({ body: { sessionId } });
  assert.equal((await select('s2')).json.ok, false);
  publish('speech-b', 'w1:p1');
  await wait(700);
  assert.equal((await select('s1')).json.ok, false);
  assert.equal((await select('nope')).json.ok, false);
  assert.equal((await select('s2')).json.ok, true);
  await wait(60);
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ control: 'switch', pane: 'w1:p2' }]);
  made.stop();
  server.close();
});

test('a control the voice does not know is refused', async () => {
  live('speech-c');
  const made = activate({ core: { Tail }, config: { speechDir: 'speech-c', socket: 'c.sock', stateDir: runtime }, rows: () => rows, broadcast: () => {} });
  assert.equal((await made.routes['POST /control']({ body: { action: 'rm -rf' } })).json.ok, false);
  made.stop();
});
