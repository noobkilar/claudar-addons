import { host } from './host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { use } from '../web/core.js';
const { FORGE_WORDS } = await import(host('web/forge.js'));
const { uiPager } = await import(host('web/ui.js'));

const node = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(), dataset: {}, setAttribute() {}, append() {}, addEventListener(type, fn) { (this.listeners ??= {})[type] = fn; }, focus() {}, replaceChildren(...c) { this.children = c.flat(); } });
globalThis.Node = class {};
globalThis.document = { createElement: (tag) => ({ ...node(tag), addEventListener() {}, append(...c) { this.children.push(...c); } }), addEventListener() {}, getElementById: () => dialog, querySelectorAll: () => [], documentElement: { lang: 'fr' }, createElementNS: () => node('svg') };
globalThis.requestAnimationFrame = () => {};

const latestDraftIds = [];
const dialog = { open: false };
let readerBody = null;
let shownViewId = 's1';
const actions = Array.from({ length: 120 }, (_, i) => ({ id: `e${i}`, at: '2026-12-01T10:00:00Z', kind: 'machine', verb: 'lancé', group: 'machine', category: 'Poste', object: `machine:${i}`, title: `Commande ${i}` }));
use({
  el: node,
  api: { get: async (path) => ({ ok: true, data: path.startsWith('/effects') ? { actions, latestDraftIds } : {} }), post: async () => ({ ok: true }) },
  viewId: () => shownViewId,
  isOn: () => true,
  setBadge() {},
  relativeTime: () => '',
  uiLocale: () => 'fr',
  explain: () => null,
  recall: (key, fallback) => fallback,
  remember() {},
  skeleton: () => node('skeleton'),
  slackMrkdwn: (text) => text,
  profile: () => ({}),
  slackAppLink: () => null,
  reader: () => { dialog.open = true; readerBody = node('div'); return readerBody; },
  forge: { FORGE_WORDS },
  ui: {
    pager: uiPager,
    button: (label, attrs) => node('button', attrs, label),
    iconButton: (glyph, attrs) => node('button', attrs, glyph),
    card: (children, { tag, ...attrs }) => node(tag, attrs, ...children),
    chip: (content) => node('span', {}, content),
    empty: (content) => node('p', {}, content),
  },
});
const { effectsAddon, draftButtons, isEditingEffects, cardTitle, effectsMayHaveChanged } = await import('../web/effects.js');

const find = (from, isWanted) => [from, ...(from?.children ?? []).flatMap((c) => find(c, isWanted))].filter((n) => n?.tag && isWanted(n));
const textOf = (n) => (typeof n === 'string' ? n : (n?.children ?? []).map(textOf).join(''));

test('the panel draws one window of cards while its lead line counts every action', async () => {
  effectsAddon();
  await new Promise((resolve) => setImmediate(resolve));
  const drawn = effectsAddon();
  assert.equal(find(drawn, (n) => n.tag === 'article').length, 50);
  assert.match(textOf(find(drawn, (n) => /fx-lead/.test(n.attrs.class ?? ''))[0]), /^120 actions/);
  assert.equal(find(drawn, (n) => n.tag === 'div' && n.className === 'ui-window').length, 2);
});

globalThis.DOMParser = class { parseFromString(text) { return { body: { textContent: text } }; } };

test('a card holds a type, a title, a status and a category, whatever the kind', async () => {
  const kinds = ['gmail_draft', 'slack_message', 'jira', 'jira_draft', 'ticket_draft', 'mr', 'artifact', 'other', 'worktree', 'machine', 'outside', 'project', 'session', 'unknown'];
  actions.splice(0, actions.length, ...kinds.map((kind, i) => ({ id: `k${i}`, at: '2026-12-01T10:00:00Z', kind, verb: 'lancé', group: 'machine', category: 'Poste', object: `o:${i}`, title: `Titre ${i}`, text: 'corps du message', to: 'quelqu’un', folder: '/tmp/x', why: 'parce que', output: 'sortie', command: 'ls', ref: { key: 'ABC-1' }, isDanger: i === 0, scopes: [{ label: 'Seulement ceci', match: 'x' }] })));
  effectsAddon();
  await new Promise((resolve) => setImmediate(resolve));
  const cards = find(effectsAddon(), (n) => n.tag === 'article');
  assert.equal(cards.length, kinds.length);
  for (const c of cards) {
    const head = find(c, (n) => /fx-head/.test(n.attrs.class ?? ''))[0];
    assert.equal(head.children.length, 4, c.attrs['data-effect']);
    assert.deepEqual(find(c, (n) => /fx-(excerpt|detail|where|to|why|head-acts)\b/.test(n.attrs.class ?? '')), [], c.attrs['data-effect']);
    assert.equal(find(c, (n) => n.tag === 'button').length, 0, c.attrs['data-effect']);
  }
  assert.match(textOf(cards[0]), /irréversible/);
  assert.equal(find(cards[0], (n) => /fx-foot/.test(n.attrs.class ?? '')).length, 1);
});

const draft = { id: 'd1', kind: 'slack_local', text: 'hello', ref: { file: '/h/a.md' } };
const namesOf = (buttons) => buttons.map((b) => /fx-draft-(send|update|cancel)/.exec(b.attrs.class)[1]);

test('a draft whose send is ordered, or of an unsure session, offers no send', () => {
  assert.deepEqual(namesOf(draftButtons(draft, 's1')), ['send', 'update', 'cancel']);
  assert.deepEqual(namesOf(draftButtons({ ...draft, isSending: true }, 's1')), ['update', 'cancel']);
  assert.deepEqual(namesOf(draftButtons({ ...draft, isUnsure: true }, 's1')), ['update', 'cancel']);
});

test('the card of an open draft carries its gestures, a past version and a send carry none', async () => {
  const at = '2026-12-01T10:00:00Z';
  const of = (id, rest) => ({ id, at, kind: 'slack_local', verb: 'brouillon', group: 'seen/drafts', category: 'Brouillons', object: `draft:${id}`, text: 'hello', to: '#team', ref: { file: `/h/${id}.md` }, scopes: [], ...rest });
  actions.splice(0, actions.length, of('open'), of('ordered', { isSending: true }), of('old'), of('there', { kind: 'slack_draft' }), of('sent', { kind: 'slack_message', group: 'seen/messages' }));
  latestDraftIds.splice(0, latestDraftIds.length, 'open', 'ordered', 'there');
  // A view keeps its load for a minute: only another one reads the new drafts.
  shownViewId = 's2';
  effectsAddon();
  await new Promise((resolve) => setImmediate(resolve));
  const gestures = find(effectsAddon(), (n) => n.tag === 'article').map((c) => [c.attrs['data-effect'], find(c, (n) => n.tag === 'button').map((b) => /fx-draft-(send|edit|update|cancel)/.exec(b.attrs.class)[1])]);
  assert.deepEqual(gestures, [['open', ['send', 'edit', 'cancel']], ['ordered', ['edit', 'cancel']], ['old', []], ['there', ['cancel']], ['sent', []]]);
});

test('a focused box does not hold the repaint, a field being typed in does', () => {
  const focused = (type) => {
    const active = { matches: (selector) => (type === 'textarea' ? /textarea/.test(selector) : /input/.test(selector) && !selector.includes(`not([type=${type}])`)) };
    document.activeElement = active;
    return isEditingEffects({ contains: () => true });
  };
  assert.deepEqual(['textarea', 'text', 'checkbox', 'radio'].map(focused), [true, true, false, false]);
});

test('a deleted draft with no recipient is titled by its file', () => {
  assert.equal(cardTitle({ kind: 'slack_local', verb: 'supprimé', title: null, ref: { file: '/h/claudar/drafts/slack/release-note.md' } }), 'release-note');
});

const writes = (...texts) => texts.map((text, i) => ({ id: `w${i}`, at: `2026-12-01T10:0${i}:00Z`, kind: 'slack_local', verb: i ? 'réécrit' : 'brouillon', group: 'seen/drafts', category: 'Brouillons', object: 'draft:/h/a.md', text, to: '#team', ref: { file: '/h/a.md' }, scopes: [] })).reverse();

test('a draft written twice has one card, on its latest text, and a past or sent one keeps its own', async () => {
  const [second, first] = writes('first text', 'second text');
  const sent = { ...first, id: 'sent', kind: 'slack_message', group: 'seen/messages', object: 'draft:/h/b.md', verb: 'envoyé' };
  const closed = [{ ...first, id: 'c0', object: 'draft:/h/c.md' }, { ...first, id: 'c1', object: 'draft:/h/c.md', verb: 'supprimé', text: null }];
  actions.splice(0, actions.length, second, first, sent, ...closed);
  latestDraftIds.splice(0, latestDraftIds.length, second.id);
  shownViewId = 's3';
  effectsAddon();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(find(effectsAddon(), (n) => n.tag === 'article').map((c) => c.attrs['data-effect']), [second.id, sent.id, 'c0', 'c1']);
});

test('a preview open on a draft moves to its rewrite, and keeps the text being edited', async () => {
  const [second, first] = writes('first text', 'second text');
  actions.splice(0, actions.length, first);
  latestDraftIds.splice(0, latestDraftIds.length, first.id);
  shownViewId = 's4';
  effectsAddon();
  await new Promise((resolve) => setImmediate(resolve));
  find(effectsAddon(), (n) => n.tag === 'article')[0].attrs.onclick({ target: { closest: () => null } });
  assert.equal(find(readerBody, (n) => n.tag === 'textarea')[0].value, 'first text');
  actions.splice(0, actions.length, second, first);
  latestDraftIds.splice(0, latestDraftIds.length, second.id);
  effectsMayHaveChanged('s4');
  await new Promise((resolve) => setTimeout(resolve, 1400));
  assert.equal(find(readerBody, (n) => n.tag === 'textarea')[0].value, 'second text');
});

test('a rewrite does not take back a text being edited in the open preview', async () => {
  const [second, first] = writes('first text', 'second text');
  actions.splice(0, actions.length, first);
  latestDraftIds.splice(0, latestDraftIds.length, first.id);
  shownViewId = 's5';
  effectsAddon();
  await new Promise((resolve) => setImmediate(resolve));
  find(effectsAddon(), (n) => n.tag === 'article')[0].attrs.onclick({ target: { closest: () => null } });
  const area = find(readerBody, (n) => n.tag === 'textarea')[0];
  area.value = 'my edit';
  area.listeners.input();
  actions.splice(0, actions.length, second, first);
  latestDraftIds.splice(0, latestDraftIds.length, second.id);
  effectsMayHaveChanged('s5');
  await new Promise((resolve) => setTimeout(resolve, 1400));
  assert.equal(find(readerBody, (n) => n.tag === 'textarea')[0].value, 'my edit');
});
