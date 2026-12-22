import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishRules } from '../server/publish.mjs';

function recorder({ shared = { rules: [] } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'claudar-publish-'));
  const calls = [];
  let written = null;
  const run = async (command, args, { cwd }) => {
    calls.push([command, ...args].join(' '));
    if (command === 'gh' && args[0] === 'repo') {
      const tree = args[3];
      mkdirSync(join(tree, 'effects'), { recursive: true });
      writeFileSync(join(tree, 'effects', 'rules.json'), JSON.stringify(shared));
    }
    if (args[0] === 'commit') written = JSON.parse(readFileSync(join(cwd, 'effects', 'rules.json'), 'utf8'));
    return command === 'gh' && args[0] === 'pr' ? 'https://github.com/x/y/pull/1\n' : '';
  };
  return { dir, calls, run, scratch: () => dir, written: () => written };
}
const rules = [{ match: 'tool:herdr', do: 'hide', label: 'herdr' }, { match: 'session:secret', do: 'hide', label: 'x' }];

test('publishing clones the catalog, opens a pull request with the shareable rules and tidies the clone', async () => {
  const made = recorder();
  assert.equal(await publishRules({ rules, run: made.run, now: () => 1, scratch: made.scratch }), 'https://github.com/x/y/pull/1');
  assert.deepEqual(made.written().rules.map((r) => r.match), ['tool:herdr']);
  assert.deepEqual(made.calls.map((c) => c.split(' ').slice(0, 2).join(' ')), ['gh repo', 'git switch', 'git add', 'git commit', 'git push', 'gh pr']);
  assert.match(made.calls[0], /^gh repo clone noobkilar\/claudar-addons .*catalog -- --depth 1$/);
  assert.equal(existsSync(made.dir), false);
});

test('nothing new, nothing is opened, and the clone still goes', async () => {
  const made = recorder({ shared: { rules: [{ match: 'tool:herdr', do: 'hide', label: 'herdr' }] } });
  assert.equal(await publishRules({ rules, run: made.run, now: () => 1, scratch: made.scratch }), null);
  assert.equal(made.calls.some((c) => c.startsWith('git push')), false);
  assert.equal(existsSync(made.dir), false);
});

test('a pull request that cannot be opened takes its pushed branch back', async () => {
  const made = recorder();
  const run = (command, args, options) => (command === 'gh' && args[0] === 'pr' ? Promise.reject(new Error('no gh')) : made.run(command, args, options));
  await assert.rejects(publishRules({ rules, run, now: () => 1, scratch: made.scratch }), /no gh/);
  assert.equal(made.calls.some((c) => c.startsWith('git push origin --delete ops/')), true);
  assert.equal(existsSync(made.dir), false);
});

test('the shipped tables keep their lines', async () => {
  const made = recorder({ shared: { readOnly: { programs: ['ls', 'cat'] }, rules: [] } });
  let text = '';
  const run = async (command, args, options) => {
    if (args[0] === 'commit') text = readFileSync(join(options.cwd, 'effects', 'rules.json'), 'utf8');
    return made.run(command, args, options);
  };
  await publishRules({ rules, run, now: () => 1, scratch: made.scratch });
  assert.match(text, /"programs": \["ls", "cat"\]/);
});
