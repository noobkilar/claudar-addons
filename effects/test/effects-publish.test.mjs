import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishRules } from '../server/publish.mjs';

function recorder({ shared = { rules: [] } } = {}) {
  const repo = join(mkdtempSync(join(tmpdir(), 'claudar-publish-')), 'claudar');
  mkdirSync(repo);
  const calls = [];
  let written = null;
  const run = async (command, args, { cwd }) => {
    calls.push([command, ...args].join(' '));
    if (args[0] === 'worktree' && args[1] === 'add') {
      const tree = args.at(-2);
      mkdirSync(join(tree, 'addons', 'effects'), { recursive: true });
      writeFileSync(join(tree, 'addons', 'effects', 'rules.json'), JSON.stringify(shared));
    }
    if (args[0] === 'commit') written = JSON.parse(readFileSync(join(cwd, 'addons', 'effects', 'rules.json'), 'utf8'));
    return command === 'gh' ? 'https://github.com/x/y/pull/1\n' : '';
  };
  return { repo, calls, run, written: () => written };
}
const rules = [{ match: 'tool:herdr', do: 'hide', label: 'herdr' }, { match: 'session:secret', do: 'hide', label: 'x' }];

test('publishing opens a pull request with the shareable rules, from a throwaway worktree', async () => {
  const made = recorder();
  assert.equal(await publishRules({ repo: made.repo, rules, run: made.run, now: () => 1 }), 'https://github.com/x/y/pull/1');
  assert.deepEqual(made.written().rules.map((r) => r.match), ['tool:herdr']);
  const steps = made.calls.map((c) => c.split(' ').slice(0, 3).join(' '));
  assert.deepEqual(steps.map((s) => s.split(' ').slice(0, 2).join(' ')), ['git fetch', 'git worktree', 'git add', 'git commit', 'git push', 'gh pr', 'git worktree', 'git branch']);
});

test('nothing new, nothing is opened, and the worktree still goes', async () => {
  const made = recorder({ shared: { rules: [{ match: 'tool:herdr', do: 'hide', label: 'herdr' }] } });
  assert.equal(await publishRules({ repo: made.repo, rules, run: made.run, now: () => 1 }), null);
  assert.equal(made.calls.some((c) => c.startsWith('git push')), false);
  assert.match(made.calls.at(-2), /^git worktree remove/);
  assert.match(made.calls.at(-1), /^git branch -D ops\//);
});

test('a pull request that cannot be opened takes its pushed branch back', async () => {
  const made = recorder();
  const run = (command, args, options) => (command === 'gh' ? Promise.reject(new Error('no gh')) : made.run(command, args, options));
  await assert.rejects(publishRules({ repo: made.repo, rules, run, now: () => 1 }), /no gh/);
  assert.equal(made.calls.some((c) => c.startsWith('git push origin --delete ops/')), true);
});

test('the shipped tables keep their lines', async () => {
  const made = recorder({ shared: { readOnly: { programs: ['ls', 'cat'] }, rules: [] } });
  let text = '';
  const run = async (command, args, options) => {
    if (args[0] === 'commit') text = readFileSync(join(options.cwd, 'addons', 'effects', 'rules.json'), 'utf8');
    return made.run(command, args, options);
  };
  await publishRules({ repo: made.repo, rules, run, now: () => 1 });
  assert.match(text, /"programs": \["ls", "cat"\]/);
});
