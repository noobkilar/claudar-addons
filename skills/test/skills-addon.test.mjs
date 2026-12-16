import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { repoOf, skillsOf } from '../web/lib.js';

const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));

test('a path is told apart by its plugin, the global layer, a worktree root or nowhere', () => {
  const profile = { worktreeRoots: ['/w'], ticketSource: '[A-Z]+-\\d+' };
  assert.equal(repoOf('/home/x/.claude/plugins/cache/mk/superpowers/1.0/skills/a.md').key, '~plugin:superpowers');
  assert.equal(repoOf('/home/x/.claude/skills/a/SKILL.md').key, '~global');
  assert.deepEqual(repoOf('/w/api-ABC-12/src/a.js', profile), { key: 'api', label: 'api · ABC-12' });
  assert.deepEqual(repoOf('/w/api/src/a.js', profile), { key: 'api', label: 'api' });
  assert.equal(repoOf('/elsewhere/a.js', profile).key, '~other');
});

test('the skills of the session and of its subagents are grouped by name, the most called first', () => {
  const view = {
    skills: [{ name: 'a' }, { name: 'b' }],
    subagents: [{ description: 'review', skills: [{ name: 'b' }, { name: 'b' }] }],
  };
  const out = skillsOf(view);
  assert.deepEqual(out.map(([name, list]) => [name, list.length]), [['b', 3], ['a', 1]]);
  assert.deepEqual(out[0][1].map((c) => c.by), [null, 'review', 'review']);
  assert.deepEqual(skillsOf(null), []);
});

test('the manifest names a live session panel and ships its dictionary', () => {
  assert.deepEqual([manifest.id, manifest.scope, manifest.i18n], ['skills', 'session', 'web/i18n.en.json']);
  const own = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  for (const [fr, en] of Object.entries(own)) assert.equal((fr.match(/\{\}/g) ?? []).length, (en.match(/\{-?\}/g) ?? []).length, fr);
});
