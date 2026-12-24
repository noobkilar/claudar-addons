import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDigests } from '../digests.mjs';

const HOUR = 3_600_000;
const T0 = Date.parse('2026-01-10T08:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const PATHS = ['CLAUDE.md', 'rules'];

function scene() {
  const root = mkdtempSync(join(tmpdir(), 'claude-layer-digests-'));
  mkdirSync(join(root, 'rules'));
  let time = T0;
  const write = (file, text, at) => {
    writeFileSync(join(root, file), text);
    for (const path of [file, 'rules']) utimesSync(join(root, path), at / 1000, at / 1000);
  };
  write('CLAUDE.md', 'one', T0 - 10 * HOUR);
  const file = join(root, 'state', 'digests.json');
  const open = () => createDigests({ file, now: () => time });
  return { root, write, open, at: (ms) => { time = ms; } };
}

test('a session opened before the change is stale, one opened after is not', () => {
  const { root, write, open, at } = scene();
  const digests = open();
  digests.see('k', root, PATHS);
  write('rules/a.md', 'new', T0 + 2 * HOUR);
  at(T0 + 3 * HOUR);
  digests.see('k', root, PATHS);
  assert.equal(digests.isStale('k', iso(T0 + HOUR)), true);
  // Opened after the change, before anyone looked.
  assert.equal(digests.isStale('k', iso(T0 + 2.5 * HOUR)), false);
});

test('files written again with the same content change nothing', () => {
  const { root, write, open, at } = scene();
  const digests = open();
  digests.see('k', root, PATHS);
  write('CLAUDE.md', 'one', T0 + 2 * HOUR);
  at(T0 + 3 * HOUR);
  digests.see('k', root, PATHS);
  assert.equal(digests.isStale('k', iso(T0 + HOUR)), false);
  assert.equal(digests.isStale('k', iso(T0 - HOUR)), false);
});

test('a session older than the history is judged on the date of the files', () => {
  const { root, open } = scene();
  const digests = open();
  digests.see('k', root, PATHS);
  assert.equal(digests.isStale('k', iso(T0 - HOUR)), false);
  assert.equal(digests.isStale('k', iso(T0 - 20 * HOUR)), true);
});

test('a change taken back leaves the session current', () => {
  const { root, write, open, at } = scene();
  const digests = open();
  digests.see('k', root, PATHS);
  for (const [hour, text] of [[2, 'two'], [4, 'one']]) {
    write('CLAUDE.md', text, T0 + hour * HOUR);
    at(T0 + hour * HOUR + 1);
    digests.see('k', root, PATHS);
  }
  assert.equal(digests.isStale('k', iso(T0 + HOUR)), false);
  assert.equal(digests.isStale('k', iso(T0 + 3 * HOUR)), true);
});

test('the history outlives a restart, and an unknown layer or start is not stale', () => {
  const { root, write, open, at } = scene();
  open().see('k', root, PATHS);
  write('CLAUDE.md', 'two', T0 + 2 * HOUR);
  at(T0 + 3 * HOUR);
  const digests = open();
  digests.see('k', root, PATHS);
  assert.equal(digests.isStale('k', iso(T0 + HOUR)), true);
  assert.equal(digests.isStale('other', iso(T0)), false);
  assert.equal(digests.isStale('k', null), false);
});

test('a link that loops does not hang', () => {
  const { root, open } = scene();
  symlinkSync(join(root, 'rules'), join(root, 'rules', 'again'));
  const digests = open();
  digests.see('k', root, PATHS);
  assert.equal(digests.isStale('k', iso(T0 + HOUR)), false);
});
