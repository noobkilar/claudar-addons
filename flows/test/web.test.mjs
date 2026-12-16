import { test } from 'node:test';
import assert from 'node:assert/strict';
import register from '../web.js';

const el = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat(), replaceChildren(...next) { this.children = next; } });
const find = (from, isWanted) => (from?.tag ? [from, ...from.children.flatMap((c) => find(c, isWanted))].filter((n) => isWanted(n)) : []);
const flush = () => new Promise((r) => setImmediate(r));

test('« Ouvrir la session » closes the reader before the session is shown', async () => {
  const steps = [];
  const row = { skill: 'review', runs: 1, medianMs: 1000, totalWeighted: 1, medianWeighted: 1, errorRate: 0, correctionRate: 0 };
  let onRows;
  let body;
  globalThis.document = { getElementById: (id) => (id === 'reader-dialog' ? { close: () => steps.push('close') } : null) };
  const addon = register({
    el, formatTokens: String, locale: () => 'fr', skeleton: () => el('div'), rerender: () => {}, show: (id) => steps.push(`show ${id}`),
    reader: () => (body = el('div')),
    on: (event, handler) => { if (event === 'rows') onRows = handler; },
    api: { get: async (path) => ({ ok: true, data: path.startsWith('/summary') ? { summary: [row] } : [{ sessionId: 's1', startedAt: 0, endedAt: 1000 }] }) },
    ui: { button: (label, attrs) => el('button', attrs, label), chip: (c) => el('span', {}, c), empty: (c) => el('p', {}, c), pager: (items, { render }) => items.map(render) },
  });
  onRows({ attended: [{ sessionId: 's1', title: 'one' }], unattended: [] });
  addon.render();
  await flush();
  find(addon.render(), (n) => n.attrs.class === 'flow-row')[0].attrs.onclick();
  await flush();
  find(body, (n) => n.tag === 'button')[0].attrs.onclick();
  assert.deepEqual(steps, ['close', 'show s1']);
});
