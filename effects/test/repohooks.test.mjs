import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { repoHookFile, repoHooks } from '../server/repohooks.mjs';

const put = (root, path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
function repoWith(files) {
  const root = mkdtempSync(join(tmpdir(), 'claudar-hooks-'));
  execFileSync('git', ['init', '-q', root]);
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  return root;
}
const listed = async (root) => (await repoHooks(root)).files.map((f) => `${f.source} ${f.path}`);

test('git hooks, husky, config files and both CI are listed; samples are not', async () => {
  const root = repoWith({
    '.git/hooks/pre-commit': '#!/bin/sh\n', '.git/hooks/pre-push.sample': 'x', '.git/hooks/notes.txt': 'x',
    '.husky/commit-msg': 'x', '.husky/.gitignore': 'x', '.husky/_/h': 'x', 'lefthook.yml': 'x', '.pre-commit-config.yaml': 'x',
    '.github/workflows/ci.yml': 'x', '.github/workflows/README.md': 'x', '.gitlab-ci.yml': 'x',
  });
  assert.deepEqual(await listed(root), [
    'git .git/hooks/pre-commit', 'husky .husky/commit-msg', 'lefthook lefthook.yml', 'pre-commit .pre-commit-config.yaml',
    'github-actions .github/workflows/ci.yml', 'gitlab-ci .gitlab-ci.yml',
  ]);
  assert.deepEqual(await listed(join(root, '.github')), await listed(root));
});

test('core.hooksPath is the directory read, and nothing in it runs', async () => {
  const root = repoWith({ 'tools/hooks/pre-commit': '#!/bin/sh\ntouch ran\n' });
  chmodSync(join(root, 'tools/hooks/pre-commit'), 0o755);
  execFileSync('git', ['-C', root, 'config', 'core.hooksPath', 'tools/hooks']);
  assert.deepEqual(await listed(root), ['git tools/hooks/pre-commit']);
  assert.deepEqual(await repoHookFile(root, 'tools/hooks/pre-commit'), { text: '#!/bin/sh\ntouch ran\n', isTruncated: false });
  assert.equal(existsSync(join(root, 'ran')), false);
});

test('a path outside the list is refused, and a link leaving the repository is not listed', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'claudar-hooks-secret-'));
  put(outside, 'secret', 'token');
  const root = repoWith({ 'lefthook.yml': 'x', 'README.md': 'x' });
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  symlinkSync(join(outside, 'secret'), join(root, '.github/workflows/leak.yml'));
  assert.deepEqual(await listed(root), ['lefthook lefthook.yml']);
  for (const path of ['README.md', '.github/workflows/leak.yml', '../x', join(outside, 'secret'), '.git/config'])
    assert.equal(await repoHookFile(root, path), null, path);
});

test('a long file is cut at 100 KB, and a folder with no repository has nothing', async () => {
  const root = repoWith({ 'lefthook.yml': 'a'.repeat(100 * 1024 + 5) });
  const file = await repoHookFile(root, 'lefthook.yml');
  assert.equal(file.text.length, 100 * 1024);
  assert.equal(file.isTruncated, true);
  assert.deepEqual(await repoHooks(mkdtempSync(join(tmpdir(), 'claudar-norepo-'))), { repo: null, files: [] });
  assert.deepEqual(await repoHooks(null), { repo: null, files: [] });
});

test('only a git hook may be a link, and it may not widen what the other files read', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'claudar-hooks-path-'));
  put(outside, 'secret', 'token');
  const root = repoWith({ '.env': 'token', 'scripts/check': 'echo\n' });
  execFileSync('git', ['-C', root, 'config', 'core.hooksPath', outside]);
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  symlinkSync(join(outside, 'secret'), join(root, '.github/workflows/leak.yml'));
  symlinkSync(join(root, '.env'), join(root, '.github/workflows/env.yml'));
  symlinkSync(join(root, 'scripts/check'), join(outside, 'pre-commit'));
  assert.deepEqual(await listed(root), [`git ${join(outside, 'pre-commit')}`]);
});

test('husky set as the hooks directory lists each file once', async () => {
  const root = repoWith({ '.husky/pre-commit': 'x' });
  execFileSync('git', ['-C', root, 'config', 'core.hooksPath', '.husky']);
  assert.deepEqual(await listed(root), ['git .husky/pre-commit']);
});
