import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addressTarget } from '../web.js';

const current = 'http://localhost:8087/employees/list';

test('a path resolves on the page shown', () => {
  assert.deepEqual(addressTarget('/a', current), { url: 'http://localhost:8087/a', isLocal: true });
  assert.deepEqual(addressTarget(' b ', current), { url: 'http://localhost:8087/b', isLocal: true });
});

test('a local host typed without a scheme is a host, not a path', () => {
  assert.equal(addressTarget('localhost:6006/x', current).url, 'http://localhost:6006/x');
  assert.equal(addressTarget('127.0.0.1:5173', current).url, 'http://127.0.0.1:5173/');
  assert.equal(addressTarget('localhost', current).url, 'http://localhost/');
  assert.equal(addressTarget('localhost-notes', current).url, 'http://localhost:8087/localhost-notes');
});

test('a page off localhost is told apart, the frame cannot show it', () => {
  assert.deepEqual(addressTarget('https://example.com/', current), { url: 'https://example.com/', isLocal: false });
});

test('nothing typed, or an unreadable address, goes nowhere', () => {
  assert.equal(addressTarget('  ', current), null);
  assert.equal(addressTarget('http://', current), null);
});

test('the Navigateur controls have their English entries', () => {
  const dictionary = readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8');
  for (const key of ['Retour', 'Recharger', 'Adresse']) assert.match(dictionary, new RegExp(`"${key}":`), key);
});
