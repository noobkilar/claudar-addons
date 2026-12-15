import { host } from '../../effects/test/host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openFlowsIndex } from '../index.mjs';
import { depsFrom } from '../deps.mjs';

const deps = await depsFrom((name) => import(host(`server/${name}`)));
const { PING_TEXT } = await import(host('server/pings.mjs'));

let t = Date.parse('2026-12-08T10:00:00Z');
const ts = (stepMs = 1000) => new Date((t += stepMs)).toISOString();
const j = (o) => `${JSON.stringify({ timestamp: ts(), ...o })}\n`;
const typed = (text) => j({ type: 'user', message: { content: text } });
const command = (name) => typed(`<command-name>/${name}</command-name>`);
const reply = (id, tokens) => j({ type: 'assistant', message: { id, usage: { input_tokens: tokens, output_tokens: 0 }, content: [{ type: 'text', text: 'r' }] } });
const toolError = () => j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', is_error: true, content: 'boom' }] } });
const denied = () => j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'y', is_error: true, content: "The user doesn't want to proceed with this tool use." }] } });
const interrupt = () => typed('[Request interrupted by user]');

function project() {
  const root = mkdtempSync(join(tmpdir(), 'flows-'));
  mkdirSync(join(root, '-p'));
  return { root, file: (s) => join(root, '-p', `${s}.jsonl`) };
}

test('a skill run is recorded with its tokens and duration', () => {
  const { root, file } = project();
  writeFileSync(file('s1'), typed('hello') + command('cab') + reply('m1', 100) + reply('m2', 50) + command('mep'));
  const index = openFlowsIndex(':memory:', deps);
  index.scan(root);
  const [run] = index.runs({ skill: 'cab', from: 0, to: Infinity });
  assert.equal(run.weighted, 150);
  assert.equal(run.endedAt > run.startedAt, true);
  assert.equal(run.unattended, false);
});

test('an interrupt counts as a correction, a plain follow-up as a nudge', () => {
  const { root, file } = project();
  writeFileSync(file('s1'), typed('hello') + command('cab') + reply('m1', 1) + interrupt() + typed('go on') + denied() + command('mep'));
  const index = openFlowsIndex(':memory:', deps);
  index.scan(root);
  const [run] = index.runs({ skill: 'cab', from: 0, to: Infinity });
  assert.deepEqual([run.corrections, run.nudges], [2, 1]);
});

test('a tool_result with isError counts as an error', () => {
  const { root, file } = project();
  writeFileSync(file('s1'), typed('hi') + command('cab') + toolError() + command('mep'));
  const index = openFlowsIndex(':memory:', deps);
  index.scan(root);
  assert.equal(index.runs({ skill: 'cab', from: 0, to: Infinity })[0].errors, 1);
});

test('a second scan reads only appended bytes', () => {
  const { root, file } = project();
  writeFileSync(file('s1'), typed('hi') + command('cab') + reply('m1', 10));
  const index = openFlowsIndex(':memory:', deps);
  index.scan(root);
  assert.equal(index.runs({ skill: 'cab', from: 0, to: Infinity })[0].weighted, 10);
  appendFileSync(file('s1'), reply('m2', 5) + command('mep'));
  const second = index.scan(root);
  assert.equal(second.files, 1);
  const runs = index.runs({ skill: 'cab', from: 0, to: Infinity });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].weighted, 15);
});

test('summary separates unattended runs', () => {
  const { root, file } = project();
  writeFileSync(file('human'), typed('hi') + command('cab') + reply('a1', 10) + command('x'));
  writeFileSync(file('cron'), typed('<pasted_content id="1">\nDo it\n</pasted_content>') + j({ type: 'assistant', message: { id: 'b0', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'cab' } }] } }) + reply('b1', 20) + command('x'));
  const index = openFlowsIndex(':memory:', deps);
  index.scan(root);
  const rows = index.summary({ from: 0, to: Infinity }).filter((r) => r.skill === 'cab');
  assert.deepEqual(rows.map((r) => [r.unattended, r.runs]).sort(), [[false, 1], [true, 1]]);
});

test('pings are not counted', () => {
  const { root, file } = project();
  writeFileSync(file('s1'), typed('hi') + command('cab') + reply('m1', 10) + typed(PING_TEXT) + reply('m2', 999) + command('x'));
  const index = openFlowsIndex(':memory:', deps);
  index.scan(root);
  const [run] = index.runs({ skill: 'cab', from: 0, to: Infinity });
  assert.deepEqual([run.weighted, run.nudges], [10, 0]);
});
