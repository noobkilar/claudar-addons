import { test } from 'node:test';
import assert from 'node:assert/strict';
import register from '../web.js';
import { el, fakeClaudar, flush } from '../../api/test/fake-page.mjs';

globalThis.document ??= { createElementNS: (_ns, tag) => el(tag), addEventListener: () => {} };

test('a launch that fails is said', async () => {
  const { claudar, toasts } = fakeClaudar({ get: () => ({ ok: true, data: { chatmode: { isOn: false }, turns: [] } }), post: () => ({ ok: true, data: { ok: false } }) });
  claudar.el = (tag, attrs, ...children) => Object.assign(el(tag, attrs, ...children), { style: { setProperty: () => {} } });
  const anchor = register(claudar).topControl();
  await flush();
  anchor.querySelector('.vpop-switch').onclick();
  await flush();
  assert.deepEqual(toasts, ['Impossible de lancer chatmode.']);
});
