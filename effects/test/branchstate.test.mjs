import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBranchStatus, gitlabProjectOf, createBranchState } from '../server/branchstate.mjs';

test('parseBranchStatus reads upstream, ahead/behind and dirty files from porcelain v2', () => {
  const text = '# branch.oid abc\n# branch.head stories/x\n# branch.upstream origin/stories/x\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a b f.js\n? new.txt\n';
  assert.deepEqual(parseBranchStatus(text), { upstream: 'origin/stories/x', ahead: 2, behind: 1, dirty: 2 });
  assert.deepEqual(parseBranchStatus('# branch.head x\n'), { upstream: null, ahead: null, behind: null, dirty: 0 });
});

test('gitlabProjectOf reads ssh and https remotes', () => {
  assert.equal(gitlabProjectOf('git@gitlab.com:acme/product/spa.git'), 'acme/product/spa');
  assert.equal(gitlabProjectOf('https://gitlab.com/acme/ai-maintainer.git'), 'acme/ai-maintainer');
  assert.equal(gitlabProjectOf('https://github.com/a/b.git'), null);
});

test('createBranchState combines status, distance to origin/main and the project, cached', async () => {
  const calls = [];
  const exec = async (file, args) => {
    calls.push(args.slice(2).join(' '));
    if (args.includes('status')) return { stdout: '# branch.upstream origin/b\n# branch.ab +0 -0\n' };
    if (args.includes('rev-list')) return { stdout: '12\t3\n' };
    return { stdout: 'git@gitlab.com:acme/product/api.git\n' };
  };
  const states = createBranchState({ exec });
  const s = await states.of('/w/api');
  assert.deepEqual(s, { upstream: 'origin/b', ahead: 0, behind: 0, dirty: 0, mainBehind: 12, mainAhead: 3, forge: 'gitlab', project: 'acme/product/api' });
  await states.of('/w/api');
  assert.equal(calls.length, 3);
  const broken = createBranchState({ exec: async () => { throw new Error('gone'); } });
  assert.equal(await broken.of('/nope'), null);
});
