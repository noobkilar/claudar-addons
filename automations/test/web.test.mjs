import { test } from 'node:test';
import assert from 'node:assert/strict';
import register from '../web.js';
import { buttonsOf, fakeClaudar, flush } from '../../api/test/fake-page.mjs';

const rule = { id: 'r1', name: 'Tell me', isEnabled: true, once: false, when: { event: 'turn_end' }, then: [{ action: 'notify' }] };

async function panel({ get, post } = {}) {
  const page = fakeClaudar({ post, get: get ?? ((path) => ({ ok: true, data: path === '/rules' ? { rules: [rule], log: [] } : { repos: [] } })) });
  page.claudar.el = withForms(page.claudar.el);
  const addon = register(page.claudar);
  addon.render();
  await flush();
  return { ...page, section: addon.render() };
}

// The new-automation form reads its selects back: give them the little they are asked.
function withForms(el) {
  return (tag, attrs, ...children) => {
    const node = el(tag, attrs, ...children);
    if (tag === 'select') {
      node.value = '';
      Object.defineProperty(node, 'options', { get: () => node.children });
      node.querySelector = () => ({});
    }
    return node;
  };
}

test('deleting an automation takes a second click', async () => {
  const { section, posts } = await panel();
  const [remove] = buttonsOf(section, 'Supprimer');
  await remove.onclick();
  assert.equal(posts.length, 0);
  assert.equal(remove.textContent, 'Confirmer la suppression');
  await remove.onclick();
  assert.deepEqual(posts, [['/rules/delete', { id: 'r1' }]]);
});

test('a deletion that fails is said', async () => {
  const { section, toasts } = await panel({ post: () => ({ ok: false, status: 500 }) });
  const [remove] = buttonsOf(section, 'Supprimer');
  await remove.onclick();
  await remove.onclick();
  assert.deepEqual(toasts, ['La suppression a échoué.']);
});

test('rules that cannot be read are not an empty list', async () => {
  const { section } = await panel({ get: () => ({ ok: false, status: 500 }) });
  assert.match(section.textContent, /n’ont pas pu être lus/);
  assert.doesNotMatch(section.textContent, /Aucun automatisme/);
});
