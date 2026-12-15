import { host } from './host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { use } from '../web/core.js';
const { FORGE_WORDS } = await import(host('web/forge.js'));
const { uiPager } = await import(host('web/ui.js'));

const node = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(), dataset: {}, setAttribute() {}, append() {} });
globalThis.Node = class {};
globalThis.document = { createElement: (tag) => ({ ...node(tag), addEventListener() {}, append(...c) { this.children.push(...c); } }), addEventListener() {}, querySelectorAll: () => [], documentElement: { lang: 'fr' }, createElementNS: () => node('svg') };
globalThis.requestAnimationFrame = () => {};

const actions = Array.from({ length: 120 }, (_, i) => ({ id: `e${i}`, at: '2026-12-01T10:00:00Z', kind: 'machine', verb: 'lancé', group: 'machine', category: 'Poste', object: `machine:${i}`, title: `Commande ${i}` }));
use({
  el: node,
  api: { get: async (path) => ({ ok: true, data: path.startsWith('/effects') ? { actions } : {} }), post: async () => ({ ok: true }) },
  viewId: () => 's1',
  isOn: () => true,
  setBadge() {},
  relativeTime: () => '',
  uiLocale: () => 'fr',
  explain: () => null,
  recall: (key, fallback) => fallback,
  remember() {},
  skeleton: () => node('skeleton'),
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
const { effectsAddon } = await import('../web/effects.js');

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
