import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { repoOf, ruleName, ruleWhyText, rulesSummaryOf, grouped } from '../web/lib.js';
import register from '../web.js';

const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));
const profile = { worktreeRoots: ['/home/dev/work/acme', '/home/dev/work/infra'] };

test('a path is filed under its repo, its worktree, the global layer or its plugin', () => {
  assert.deepEqual(repoOf('/home/dev/work/acme/api/.claude/rules/testing.md', profile), { key: 'api', label: 'api' });
  assert.deepEqual(repoOf('/home/dev/work/acme/ai-maintainer-ABC-9542/claudar', profile), { key: 'ai-maintainer', label: 'ai-maintainer · ABC-9542' });
  assert.deepEqual(repoOf('/home/dev/.claude/rules/git-safety.md', profile), { key: '~global', label: 'Global (~/.claude)' });
  assert.deepEqual(repoOf('/home/dev/.claude/plugins/cache/devtools/day-journal/0.1.31/CLAUDE.md', profile), { key: '~plugin:day-journal', label: 'Plugin day-journal' });
  assert.deepEqual(repoOf('/home/dev/CLAUDE.md', profile), { key: '~other', label: 'Ailleurs' });
  assert.deepEqual(repoOf(null), { key: '~other', label: 'Ailleurs' });
});

test('rulesSummaryOf groups the loads per rule, keeps the first cause, and says how each rule is loaded', () => {
  const loads = [
    { at: '1', path: '/h/.claude/rules/git-safety.md', type: 'User', why: { kind: 'start' } },
    { at: '2', path: '/r/api/.claude/rules/repositories.md', type: 'Nested', why: { kind: 'read', tool: 'Read', file: '/r/api/app/X.php' } },
    { at: '3', path: '/h/.claude/rules/git-safety.md', type: 'User', why: { kind: 'compact' } },
    { at: '4', path: '/h/.claude/rules/git-safety.md', type: 'User', why: { kind: 'resume' } },
  ];
  const [user, nested] = rulesSummaryOf(loads).sort((a, b) => a.path.localeCompare(b.path));
  assert.equal(user.count, 3);
  assert.equal(user.first.why.kind, 'start');
  assert.equal(user.scope.key, 'global');
  assert.equal(nested.scope.key, 'path');
  assert.equal(ruleWhyText(nested.first.why), 'en lisant X.php (Read)');
  assert.equal(ruleWhyText({ kind: 'start' }), 'au démarrage de la session');
  assert.equal(ruleWhyText({ kind: 'compact' }), 'remise après un compactage');
  assert.equal(ruleWhyText({ kind: 'resume' }), 'remise à la reprise de la session');
  assert.equal(ruleWhyText({ kind: 'read', tool: 'Bash', command: 'cat a.md' }), 'pendant Bash : cat a.md');
  assert.equal(rulesSummaryOf([{ at: '1', path: '/r/api/CLAUDE.md', type: 'Project', why: { kind: 'start' } }])[0].scope.key, 'repo');
});

test('a rule is named by its file, and CLAUDE.md by the folder it sits in', () => {
  assert.deepEqual(ruleName('/h/.claude/rules/testing.md'), { name: 'testing', where: '' });
  assert.deepEqual(ruleName('/r/api/CLAUDE.md'), { name: 'CLAUDE.md', where: 'api' });
  assert.deepEqual(ruleName('/r/api/.claude/CLAUDE.md'), { name: 'CLAUDE.md', where: '' });
});

test('the groups come global first, repos by name, plugins, then the rest', () => {
  const keys = ['~other', '~plugin:x', 'b', '~global', 'a'].map((key) => ({ key, label: key }));
  assert.deepEqual(grouped(keys, (k) => k).map((g) => g.key), ['~global', 'a', 'b', '~plugin:x', '~other']);
});

test('the manifest names a live session panel and ships its dictionary', () => {
  assert.deepEqual([manifest.id, manifest.scope, manifest.i18n], ['rules', 'session', 'web/i18n.en.json']);
  const own = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  for (const [fr, en] of Object.entries(own)) assert.equal((fr.match(/\{\}/g) ?? []).length, (en.match(/\{-?\}/g) ?? []).length, fr);
});

const el = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat() });
const textOf = (n) => (typeof n === 'string' ? n : (n?.children ?? []).map(textOf).join(''));

test('one rule of a kind reads in the singular', () => {
  const ui = { chip: (c) => el('span', {}, c), empty: (c) => el('p', {}, c), pager: (items, { render }) => items.map(render) };
  const drawn = register({ el, ui, profile: () => profile, locale: () => 'fr', view: () => ({ rules: [{ at: '1', path: '/h/.claude/rules/a.md', type: 'User', why: { kind: 'start' } }] }) }).render();
  const summary = textOf(drawn.children[0]);
  assert.match(summary, /^1 fichier1 globale0 repo0 par chemin$/);
});
