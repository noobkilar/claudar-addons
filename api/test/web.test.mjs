import { test } from 'node:test';
import assert from 'node:assert/strict';
import register from '../web.js';
import { buttonsOf, fakeClaudar, flush } from './fake-page.mjs';

globalThis.document ??= { activeElement: null };
const HERE = '11111111-2222-3333-4444-555555555555';
const held = (id, sessionId) => ({ id, sessionId, method: 'POST', url: `https://far.test/${id}`, as: null, headers: { authorization: '•••', 'x-a': 'one' }, body: '{"item":"pen"}' });

function open({ pending = [], calls = [], post, callsAnswer } = {}) {
  const badges = [];
  const page = fakeClaudar({
    viewId: () => HERE,
    setBadge: (n) => badges.push(n),
    post,
    get: (path) => {
      if (path === '/pending') return { ok: true, data: pending };
      if (path.startsWith('/calls')) return callsAnswer ?? { ok: true, data: { calls } };
      return { ok: true, data: { api: 'plain', names: ['admin'] } };
    },
  });
  const addon = register(page.claudar);
  return { ...page, badges, addon };
}

test('a held call shows its headers and body, and the badge counts every session', async () => {
  const { addon, badges } = open({ pending: [held('far', 'other'), held('mine', HERE)] });
  const section = addon.render();
  await flush();
  const text = section.textContent;
  for (const part of ['x-a', 'one', '•••', '"item": "pen"', 'Appel d’une autre session.']) assert.ok(text.includes(part), part);
  assert.ok(text.indexOf('far.test/mine') < text.indexOf('far.test/far'), 'this session first');
  assert.equal(badges.at(-1), 2);
});

test('a held call is approved once, however many clicks', async () => {
  let answer;
  const { addon, posts } = open({ pending: [held('mine', HERE)], post: () => new Promise((r) => { answer = r; }) });
  const section = addon.render();
  await flush();
  const [approve] = buttonsOf(section, 'Envoyer');
  approve.onclick();
  approve.onclick();
  assert.equal(buttonsOf(section, 'Envoyer')[0].disabled, true);
  answer({ ok: true, data: { isDone: true } });
  await flush();
  assert.equal(posts.length, 1);
});

const stored = { id: 'c1', method: 'POST', url: 'https://far.test/orders', api: 'plain', as: 'admin', at: '2026-01-01T00:00:00Z', response: { status: 200, ms: 1, size: 2, body: '{}', headers: {} }, request: { headers: {}, own: { 'x-a': 'one', 'x-api-key': '•••' }, body: '{"item":"pen"}' } };

test('edit and replay keeps the headers, drops the masked ones, and sends once', async () => {
  let answer;
  const { addon, posts } = open({ calls: [stored], post: () => new Promise((r) => { answer = r; }) });
  const section = addon.render();
  await flush();
  buttonsOf(section, 'Modifier et rejouer')[0].onclick();
  await flush();
  assert.match(section.textContent, /En-têtes secrets non repris : x-api-key/);
  const [send] = buttonsOf(section, 'Envoyer');
  send.onclick();
  send.onclick();
  assert.equal(send.disabled, true);
  answer({ ok: true, data: { status: 'sent', call: stored } });
  await flush();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0][1].headers, { 'x-a': 'one' });
});

test('calls that cannot be read are not an empty list', async () => {
  const { addon } = open({ callsAnswer: { ok: false, status: 500 } });
  const section = addon.render();
  await flush();
  assert.match(section.textContent, /Les appels n’ont pas pu être lus/);
  assert.doesNotMatch(section.textContent, /Aucun appel/);
});
