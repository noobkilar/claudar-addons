import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activate } from '../server.mjs';

function scene({ update = true, hasRuns = true, code = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-layer-server-'));
  const answer = { version: 1, covers: ['~/.claude'], notices: ['Late'], layers: { base: { label: 'Base', installed: { build: '1' }, latest: { build: '2' }, behind: 1 } }, sessions: { s1: { layers: ['base'], staleLayers: ['base'], update: update ? { cwd: dir, command: ['bash', 'setup.sh'], script: 'setup.sh' } : null } } };
  writeFileSync(join(dir, 'fake.mjs'), code ?? `console.log(${JSON.stringify(JSON.stringify(answer))})`);
  writeFileSync(join(dir, 'setup.sh'), 'echo hello');
  const runs = [];
  const sent = [];
  const createRun = ({ command, cwd, onChange }) => {
    let state = 'idle';
    const run = { command, cwd, starts: 0, end: (next) => { state = next; return onChange(); }, state: () => ({ state, startedAt: null, endedAt: null, exitCode: null, lastError: null, lineCount: 0 }), start: () => { run.starts++; state = 'running'; onChange(); }, log: (after) => ({ lines: ['x'], next: after + 1 }) };
    runs.push(run);
    return run;
  };
  const { routes, hooks } = activate({ rows: () => [{ sessionId: 's1', cwd: dir, startedAt: null }], config: { source: `"${process.execPath}" "${join(dir, 'fake.mjs')}"` }, dataDir: dir, broadcast: (event) => sent.push(event), ...(hasRuns ? { createRun } : {}) });
  const call = async (key, { body, query = '' } = {}) => routes[key]({ body, url: new URL(`http://x/${query}`) });
  return { dir, runs, sent, hooks, call };
}

test('the status, and the reason of each session opened before a change', async () => {
  const { call, hooks } = scene();
  const { json } = await call('GET /status');
  assert.deepEqual([json.sources, json.notices, json.canRun, json.run.state], [[{ key: 'source', error: null }], ['Late'], true, 'idle']);
  assert.deepEqual(json.sessions.s1, { title: null, layers: ['source:base'], staleLayers: ['Base'], canUpdate: true, isRunOwn: false });
  assert.deepEqual(await hooks.outdatedSessions(), { s1: 'Base' });
});

test('two clicks start one run, and its end is told to every page', async () => {
  const { call, runs, sent, dir } = scene();
  const answers = await Promise.all([call('POST /run', { body: { sessionId: 's1' } }), call('POST /run', { body: { sessionId: 's1' } })]);
  assert.deepEqual(answers.map((a) => a.status), [202, 202]);
  assert.deepEqual([runs.length, runs[0].starts, runs[0].command, runs[0].cwd], [1, 1, ['bash', 'setup.sh'], dir]);
  assert.equal((await call('GET /status')).json.sessions.s1.isRunOwn, true);
  assert.deepEqual((await call('GET /log', { query: '?after=4' })).json, { lines: ['x'], next: 5 });
  const before = sent.length;
  await runs[0].end('failed');
  assert.equal(sent.length, before + 1);
  assert.equal((await call('GET /status')).json.run.state, 'failed');
  await call('POST /run', { body: { sessionId: 's1' } });
  assert.deepEqual([runs.length, runs[0].starts], [1, 2]);
});

test('the script is shown with the command that runs it', async () => {
  const { call, dir } = scene();
  assert.deepEqual((await call('GET /script', { query: '?sessionId=s1' })).json, { command: ['bash', 'setup.sh'], cwd: dir, path: join(dir, 'setup.sh'), text: 'echo hello' });
  assert.equal((await call('GET /script', { query: '?sessionId=nope' })).status, 409);
});

test('nothing runs without an update, nor on a Claudar that cannot run it', async () => {
  const none = scene({ update: false });
  assert.deepEqual(await none.call('POST /run', { body: { sessionId: 's1' } }), { status: 409, json: { code: 'no_update' } });
  const old = scene({ hasRuns: false });
  assert.deepEqual(await old.call('POST /run', { body: { sessionId: 's1' } }), { status: 409, json: { code: 'too_old' } });
  const { json } = await old.call('GET /status');
  assert.deepEqual([json.canRun, json.sessions.s1.canUpdate], [false, false]);
});

test('a command that fails gives its reason, and git goes on', async () => {
  const { call } = scene({ code: 'process.exit(2)' });
  const { json } = await call('GET /status');
  assert.match(json.sources[0].error, /code 2/);
  assert.deepEqual(json.sessions.s1.layers, ['personal']);
});
