import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import register from '../web.js';

const store = new Map();
let tick;
let status;
let isTabOpen;
let calls;
let handlers;

const claudar = () => ({
  on: (event, fn) => { handlers[event] = fn; },
  viewId: () => 's1',
  session: () => ({ id: 's1', status }),
  recall: (key, fallback) => (store.has(key) ? store.get(key) : fallback),
  remember: (key, value) => store.set(key, value),
  autoTab: {
    sync: (isRunning) => { calls.push(['sync', isRunning]); },
    reopen: () => { calls.push(['reopen']); },
    has: () => isTabOpen,
  },
});

beforeEach(() => {
  store.clear();
  calls = [];
  handlers = {};
  status = 'idle';
  isTabOpen = false;
  globalThis.setInterval = (fn) => { tick = fn; return { unref() {} }; };
  register(claudar());
});

const page = { id: 'p1', url: 'http://localhost/', title: '' };

test('a page shown by the viewed session brings the tab forward', () => {
  handlers.pages({ sessionId: 's1', page });
  assert.deepEqual(calls, [['reopen']]);
});

test('a page shown by another session leaves the tab alone', () => {
  handlers.pages({ sessionId: 's2', page });
  assert.deepEqual(calls, []);
});

test('with Auto off a page does not bring the tab forward', () => {
  store.set('browser.autoOpen', false);
  handlers.pages({ sessionId: 's1', page });
  assert.deepEqual(calls, []);
});

test('the tab it brought forward stays while the session works or waits, and goes when it stops', () => {
  isTabOpen = true;
  for (const running of ['working', 'blocked']) { status = running; tick(); }
  assert.deepEqual(calls, []);
  status = 'idle';
  tick();
  assert.deepEqual(calls, [['sync', false]]);
});

test('turning Auto off closes the tab it brought forward', () => {
  isTabOpen = true;
  status = 'working';
  store.set('browser.autoOpen', false);
  tick();
  assert.deepEqual(calls, [['sync', false]]);
});
