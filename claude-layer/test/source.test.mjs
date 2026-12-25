import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askSource, wordsOf } from '../source.mjs';

const dir = mkdtempSync(join(tmpdir(), 'claude-layer source-'));
let count = 0;
const ask = (code, options = {}) => {
  const file = join(dir, `fake ${count++}.mjs`);
  writeFileSync(file, code);
  return askSource({ command: `"${process.execPath}" "${file}"`, sessions: [{ id: 's1', cwd: '/a', startedAt: null }], ...options });
};

test('a command line is cut like a shell does, and nothing in it runs', () => {
  assert.deepEqual(wordsOf('node "a b.mjs" \'c d\' e\\ f --x="1 2"'), ['node', 'a b.mjs', 'c d', 'e f', '--x=1 2']);
  assert.deepEqual(wordsOf('~/bin/x "~/y" $(rm) ; a', '/home/dev'), ['/home/dev/bin/x', '~/y', '$(rm)', ';', 'a']);
  assert.deepEqual(wordsOf('  '), []);
});

test('the sessions go in, the layers come out, what is malformed is dropped', async () => {
  const { answer } = await ask(`
    let text = ''; for await (const part of process.stdin) text += part;
    const { version, sessions: [{ id }] } = JSON.parse(text);
    console.log(JSON.stringify({ version, covers: ['~/.claude', 3], notices: ['Late'],
      layers: { web: { label: 'Web', installed: { build: 8, at: 'x' }, latest: { build: '10' }, behind: 2 }, odd: { behind: -1 }, bad: 'no' },
      sessions: { [id]: { layers: ['web', 'ghost'], staleLayers: ['web'], update: { cwd: '/w', command: ['bash', 'setup.sh'], script: 'setup.sh' } }, s2: { layers: 'no', update: { cwd: '/w', command: 'rm x' } } } }));`);
  assert.deepEqual(answer, {
    layers: { web: { label: 'Web', installed: { build: '8', at: 'x' }, latest: { build: '10' }, behind: 2 }, odd: { label: 'odd', installed: null, latest: null, behind: null } },
    sessions: { s1: { layers: ['web'], staleLayers: ['web'], update: { cwd: '/w', command: ['bash', 'setup.sh'], script: 'setup.sh' } }, s2: { layers: [], staleLayers: [], update: null } },
    covers: ['~/.claude'], notices: ['Late'],
  });
});

test('a command that fails, talks before its JSON or answers something else says why', async () => {
  const errors = await Promise.all([
    ask('console.error("first"); console.error("no access"); process.exit(3)'),
    ask('console.log("Loading"); console.log("{}")'),
    ask('console.log(JSON.stringify({ version: 2, layers: {}, sessions: {} }))'),
    ask(''),
    askSource({ command: '/no/such/program', sessions: [] }),
    askSource({ command: '""', sessions: [] }),
  ]);
  const expected = [/code 3\) : no access/, /JSON seul/, /forme attendue/, /JSON seul/, /n’a pas démarré/, /vide/];
  errors.forEach(({ error }, i) => assert.match(error, expected[i]));
});

test('a command that never ends is stopped, with what it started', async () => {
  const started = Date.now();
  const { error } = await ask('import { spawn } from "node:child_process"; spawn("sleep", ["30"], { stdio: "inherit" }); setInterval(() => {}, 1000);', { timeoutMs: 700 });
  assert.match(error, /pas répondu/);
  assert.ok(Date.now() - started < 10_000);
});
