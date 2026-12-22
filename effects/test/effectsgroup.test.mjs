import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByObject, filterByCategory, sectionsByCategory, forgeWordsOf, isInEffectGroup, worktreeTitle, hiddenKeysOf, shownActions, EFFECT_GROUPS, needsTranslation, unseenOf } from '../web/effectsgroup.js';

test('a worktree card is titled by the folder its command names, before its ticket', () => {
  assert.equal(worktreeTitle({ ref: { path: '/home/x/.worktrees/claudar-GH-1-orchestrator' }, ticket: { key: 'GH-1' } }), 'claudar-GH-1-orchestrator');
  assert.equal(worktreeTitle({ ref: { path: '$W/api-GH-2' }, ticket: { key: 'GH-2' } }), 'GH-2');
});

test('a worktree card is titled by its folders, else by its ticket', () => {
  assert.equal(worktreeTitle({ worktrees: [{ name: 'claudar-GH-6-follow-clear' }], ticket: { key: 'GH-6' } }), 'claudar-GH-6-follow-clear');
  assert.equal(worktreeTitle({ worktrees: [{ name: 'a' }, { name: 'b' }] }), 'a, b');
  assert.equal(worktreeTitle({ worktrees: [], ticket: { key: 'GH-6' }, ref: { path: null } }), 'GH-6');
});

const t = (m) => `2026-12-10T13:${String(m).padStart(2, '0')}:00Z`;
const draft = 'draft:/h/.local/state/claudar/drafts/gmail/fin.md';
const actions = [
  { id: 'a5', at: t(28), kind: 'gmail_local', verb: 'supprimé', object: draft, category: 'Communication', state: 'done' },
  { id: 'a4', at: t(28), kind: 'gmail_sent', verb: 'envoyé', object: draft, category: 'Communication', state: 'done', title: 'Acme | Fin' },
  { id: 'x1', at: t(20), kind: 'jira', verb: 'commenté', object: 'jira:ABC-1', category: 'Jira', state: 'done' },
  { id: 'a1', at: t(16), kind: 'gmail_local', verb: 'brouillon', object: draft, category: 'Communication', state: 'done', title: 'Acme | Fin' },
  { id: 'a2', at: t(17), kind: 'gmail_local', verb: 'réécrit', object: draft, category: 'Communication', state: 'done', title: 'Acme | Fin' },
  { id: 'a3', at: t(18), kind: 'gmail_local', verb: 'réécrit', object: draft, category: 'Communication', state: 'done', title: 'Acme | Fin' },
];

test('a draft written, rewritten twice, sent, deleted is one object with five entries in order', () => {
  const [first, second] = groupByObject(actions, []);
  assert.equal(first.object, draft, 'the object acted on last comes first');
  assert.deepEqual(first.entries.map((e) => e.verb), ['brouillon', 'réécrit', 'réécrit', 'envoyé', 'supprimé']);
  assert.equal(first.lastAt, t(28));
  assert.equal(first.category, 'Communication');
  assert.equal(first.title, 'Acme | Fin');
  assert.equal(second.object, 'jira:ABC-1');
});

test('a change the session did not cause is an observed entry of its object', () => {
  const objects = groupByObject([{ id: 'm1', at: t(1), kind: 'mr', verb: 'créée', object: 'mr:p!1', category: 'Merge requests', state: 'done' }],
    [{ object: 'mr:p!1', at: t(40), value: 'merged' }]);
  assert.deepEqual(objects[0].entries.map((e) => [e.verb, e.isObserved]), [['créée', false], ['merged', true]]);
  assert.equal(objects[0].lastAt, t(40));
});

test('an observed change on an object the session never touched is not shown', () => {
  assert.deepEqual(groupByObject([], [{ object: 'mr:p!9', at: t(1), value: 'merged' }]), []);
});

test('the category filter hides actions and objects alike', () => {
  assert.deepEqual(filterByCategory(actions, ['Communication']).map((a) => a.id), ['x1']);
  assert.deepEqual(filterByCategory(groupByObject(actions, []), ['Jira']).map((o) => o.object), [draft]);
});

import { readFileSync } from 'node:fs';

test('a type label is the type alone: the header adds the verb, so « envoyé » is never said twice', () => {
  const source = readFileSync(new URL('../web/effects.js', import.meta.url), 'utf8');
  const labels = /const EFFECT_KIND_LABEL = (\{[^}]+\})/.exec(source)[1];
  assert.doesNotMatch(labels, /·/);
});

test('grouped objects sit under their category, in the filter order, newest first inside one', async () => {
  const { sectionsByCategory } = await import('../web/effectsgroup.js');
  const objects = [
    { object: 'mr:1', category: 'Merge requests' },
    { object: 'draft:a', category: 'Communication' },
    { object: 'draft:b', category: 'Communication' },
  ];
  const sections = sectionsByCategory(objects, ['Communication', 'Merge requests', 'Jira']);
  assert.deepEqual(sections.map((s) => s.title), ['Communication', 'Merge requests']);
  assert.deepEqual(sections[0].items.map((o) => o.object), ['draft:a', 'draft:b']);
  assert.deepEqual(sectionsByCategory([{ object: 'x', category: 'Inconnue' }], ['Jira']).map((s) => s.title), ['Inconnue']);
});

test('each forge has its words and its own group, an unknown one has none', () => {
  assert.equal(forgeWordsOf('github').title, 'Pull requests');
  assert.equal(forgeWordsOf('gitlab').title, 'Merge requests');
  assert.equal(forgeWordsOf(null), null);
  assert.equal(groupByObject([{ id: 'm', at: t(1), kind: 'mr', forge: 'github', object: 'o', state: 'done' }], [])[0].forge, 'github');
});

test('the groups hidden are those unticked on the page, else the settings’ ones', () => {
  assert.deepEqual(hiddenKeysOf(null, ['project/files']), ['project/files']);
  assert.deepEqual(hiddenKeysOf([], ['project/files']), []);
});

test('an action is in the group it was filed in, and a hidden one is not counted', () => {
  assert.equal(EFFECT_GROUPS.find((g) => isInEffectGroup({ group: 'seen/code' }, g)).title, 'Code partagé');
  assert.deepEqual(shownActions([{ id: 'a', group: 'project/files' }, { id: 'b', group: 'seen/code' }], ['project/files']).map((e) => e.id), ['b']);
});

test('a short description is told apart by its language', () => {
  for (const text of ['Push the branch', 'Merge and install', 'Commit the design']) assert.equal(needsTranslation(text, 'fr'), true, text);
  for (const text of ['Pousse la branche', 'Fusion et installation', 'Vérifie les tests', 'git', '']) assert.equal(needsTranslation(text, 'fr'), false, text);
  assert.equal(needsTranslation('Pousse la branche', 'en'), true);
  assert.equal(needsTranslation('Push the branch', 'en'), false);
});

test('a rule just made is confirmed by what it did and to what', async () => {
  const { ruleNotice } = await import('../web/effectsgroup.js');
  assert.equal(ruleNotice('approve', 'bash'), 'Approuvé : « bash », rangé dans « Approuvées ».');
  assert.equal(ruleNotice('hide', 'bash'), 'Caché : « bash ».');
  assert.equal(ruleNotice('move', 'bash', 'Scripts lancés'), '« bash » classé dans « Scripts lancés ».');
});

test('the confirmation leads to where the card went', async () => {
  const { ruleDestination } = await import('../web/effectsgroup.js');
  assert.deepEqual(ruleDestination('approve', null, ['approved']), { group: 'approved' });
  assert.deepEqual(ruleDestination('move', 'scripts', ['approved']), { group: 'scripts' });
  assert.deepEqual(ruleDestination('hide', null, []), { isRuleList: true });
});

test('only an effect among those remembered can be unseen, however long the list', () => {
  const list = Array.from({ length: 600 }, (_, i) => ({ id: `e${i}` }));
  const seen = list.slice(1, 500).map((e) => e.id);
  assert.deepEqual([...unseenOf(list, seen, 500)], ['e0']);
});
