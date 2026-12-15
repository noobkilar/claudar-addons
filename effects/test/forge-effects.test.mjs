import { host } from './host.mjs';
import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { createForges, signOf } = await import(host('web/forge.js'));
const { parseProfile, publicProfile, useProfile } = await import(host('server/profile.mjs'));
import { effectsOf, mrRefOf, objectOf } from '../server/effects.mjs';
const { liveRefOf, reviewRefOf } = await import(host('server/forgerefs.mjs'));
import { forgeProjectOf } from '../server/branchstate.mjs';

const f = createForges({ gitlab: { host: 'https://git.example.com:8443/gitlab' } });

const linesOf = (...commands) => commands.flatMap((command, i) => [
  { type: 'assistant', timestamp: `2026-12-12T10:0${i}:00Z`, message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command } }] } },
  { type: 'user', timestamp: `2026-12-12T10:0${i}:01Z`, message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: '' }] } },
]);
const seen = (command) => effectsOf(linesOf(command)).filter((e) => e.kind === 'mr').map((e) => `${e.forge} ${e.verb}`);
test('server refs and object keys carry a host only when it is not the default', () => {
  useProfile({ gitlab: { host: 'git.example.com' } });
  try {
    const mine = mrRefOf('créée : https://git.example.com/g/a/-/merge_requests/1');
    assert.deepEqual(mine, { project: 'g/a', iid: 1 });
    assert.equal(objectOf({ kind: 'mr', ref: mine }), 'mr:g/a!1');
    assert.equal(objectOf({ kind: 'mr', ref: mrRefOf('https://gitlab.com/g/a/-/merge_requests/1') }), 'mr:@gitlab.com|g/a!1');
    assert.equal(objectOf({ kind: 'mr', ref: mrRefOf('https://github.com/me/a/pull/1') }), 'mr:github:me/a!1');
    assert.deepEqual(forgeProjectOf('git@git.example.com:g/a.git'), { forge: 'gitlab', project: 'g/a' });
  } finally {
    useProfile(null);
  }
});


test('forge writes are effects, on each noun', () => {
  const table = [
    ['gh pr create --fill', 'github créée'],
    ['rtk gh pr merge 5 --merge', 'github fusionnée'],
    ['glab mr approve 3', 'gitlab approuvée'],
    ['gh -R o/r issue close 2', 'github issue fermée'],
    ['glab release create v1', 'gitlab release créée'],
    ['gh workflow run deploy.yml', 'github lancé'],
    ['glab ci cancel 4', 'gitlab annulé'],
    ['gh api -XPATCH repos/o/r/pulls/1 -F body=@f', 'github écrit'],
    ['gh api repos/o/r/issues -f title=x', 'github écrit'],
    ["gh api graphql -f query='mutation{closePullRequest(input:{}){clientMutationId}}'", 'github écrit'],
  ];
  for (const [command, expected] of table) assert.deepEqual(seen(command), [expected], command);
});

test('forge reads and quoted text are not effects', () => {
  for (const command of ['gh pr view 1', 'gh api repos/o/r', 'gh api -X GET search/issues -f q=x', "gh api graphql -f query='{viewer{login}}'", 'echo "gh pr close 1"', 'gh run view 3'])
    assert.deepEqual(seen(command), [], command);
});

test('each forge keeps its name on its card, both filed as shared code, whatever the profile says', () => {
  for (const conf of [{ gitlab: {} }, {}]) {
    useProfile(conf);
    try {
      assert.deepEqual(effectsOf(linesOf('gh pr create', 'glab mr create')).map((e) => [e.forge, e.group]), [['github', 'seen/code'], ['gitlab', 'seen/code']]);
    } finally {
      useProfile(null);
    }
  }
});


test('a pull request or an issue is titled by its --title, its description or its number, never its command', () => {
  const titleOf = (command, description) => effectsOf([
    { type: 'assistant', timestamp: '2026-12-12T10:00:00Z', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command, ...(description && { description }) } }] } },
    { type: 'user', timestamp: '2026-12-12T10:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'https://github.com/o/r/pull/7' }] } },
  ]).find((e) => e.kind === 'mr')?.title;
  assert.equal(titleOf('cd /tmp/x && gh issue create -R o/r --title "Effects: put the time back" --body "b"'), 'Effects: put the time back');
  assert.equal(titleOf("gh pr create --title 'Fix it' --body b"), 'Fix it');
  assert.equal(titleOf('gh pr merge 7 --merge', 'Merge the fix'), 'Merge the fix');
  assert.equal(titleOf('gh pr merge 7 --merge'), 'PR #7');
});
