import { host } from './host.mjs';
import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgeProjectOf } from '../server/branchstate.mjs';
const { createGithubState } = await import(host('server/githubstate.mjs'));
const { createForges } = await import(host('web/forge.js'));
const { createForgeState } = await import(host('server/forgestate.mjs'));
import { effectsOf, mrRefOf } from '../server/effects.mjs';

test('the forge is read from the remote, ssh or https', () => {
  assert.deepEqual(forgeProjectOf('git@github.com:me/app.git'), { forge: 'github', project: 'me/app' });
  assert.deepEqual(forgeProjectOf('https://github.com/me/app'), { forge: 'github', project: 'me/app' });
  assert.deepEqual(forgeProjectOf('git@gitlab.com:g/sub/app.git'), { forge: 'gitlab', project: 'g/sub/app' });
  assert.equal(forgeProjectOf('https://example.com/me/app.git'), null);
});

const PR = {
  number: 7, title: 'Add it', state: 'OPEN', isDraft: false, mergeStateStatus: 'CLEAN', url: 'https://github.com/me/app/pull/7', author: { login: 'ada' },
  statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }], latestReviews: [{ state: 'APPROVED', author: { login: 'me' } }],
};
const threadsOf = (...resolved) => JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: resolved.map((isResolved) => ({ isResolved })) } } } } });
const ghWith = (pr, threads = () => threadsOf()) => async (args) => {
  if (args[0] === 'api' && args[1] === 'graphql') return threads(args);
  if (args[0] === 'api') return JSON.stringify({ login: 'me' });
  return JSON.stringify(args[1] === 'list' ? [pr] : pr);
};

test('gh pr commands show as effects with their link', () => {
  assert.deepEqual(mrRefOf('https://github.com/me/app/pull/7'), { forge: 'github', project: 'me/app', iid: 7 });
  const lines = [
    { type: 'assistant', timestamp: '2026-12-11T10:00:00Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'gh pr create --fill', description: 'Open the PR' } }] } },
    { type: 'user', timestamp: '2026-12-11T10:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'https://github.com/me/app/pull/7' }] } },
  ];
  const [effect] = effectsOf(lines);
  assert.equal(effect.kind, 'mr');
  assert.equal(effect.link, 'https://github.com/me/app/pull/7');
  assert.equal(effect.object, 'mr:github:me/app!7');
});

