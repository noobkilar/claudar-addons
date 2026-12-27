import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiCalls } from '../calls.mjs';

const SID = '11111111-2222-3333-4444-555555555555';
const fakeSend = async (req) => ({ id: `c${Math.random()}`, at: new Date().toISOString(), api: req.api.name, method: req.method, url: req.api.base + req.target, as: 'admin', request: { headers: {}, body: null }, response: { status: 200, ms: 1, headers: {}, body: '{}', isJson: true, size: 2 } });

function setup({ base = 'https://test1.example.com/api', production = ['app.example.com'], timeoutMs = 2000 } = {}) {
  const events = [];
  const calls = createApiCalls({
    stateDir: mkdtempSync(join(tmpdir(), 'claudar-apicalls-')),
    broadcast: (name, data) => events.push({ name, data }),
    timeoutMs,
    apiOf: () => ({ name: 'api', base, production }),
    send: fakeSend,
  });
  return { calls, events };
}

test('remote call from a session waits for approval', async () => {
  const { calls, events } = setup();
  let settled = false;
  const pending = calls.send({ sessionId: SID, method: 'GET', target: '/v3/me' }, { by: 'session' }).then((r) => { settled = true; return r; });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(settled, false);
  const held = calls.pending();
  assert.equal(held.length, 1);
  assert.equal(held[0].url, 'https://test1.example.com/api/v3/me');
  assert.ok(events.some((e) => e.name === 'apicalls-pending'));
  assert.equal(calls.approve(held[0].id), true);
  const result = await pending;
  assert.equal(result.status, 'sent');
  assert.equal(result.call.response.status, 200);
  assert.deepEqual(calls.pending(), []);
});

test('production write refused', async () => {
  const { calls } = setup({ base: 'https://app.example.com/api' });
  const r = await calls.send({ sessionId: SID, method: 'POST', target: '/v3/x' }, { by: 'page' });
  assert.equal(r.status, 'refused');
  assert.match(r.why, /production/);
  const read = await calls.send({ sessionId: SID, method: 'GET', target: '/v3/x' }, { by: 'page' });
  assert.equal(read.status, 'sent');
});

test('the page sends remote at once', async () => {
  const { calls } = setup();
  const r = await calls.send({ sessionId: SID, method: 'GET', target: '/v3/me' }, { by: 'page' });
  assert.equal(r.status, 'sent');
});

test('local call from a session goes at once', async () => {
  const { calls } = setup({ base: 'http://localhost:8083/api' });
  assert.equal((await calls.send({ sessionId: SID, method: 'DELETE', target: '/v3/me' }, { by: 'session' })).status, 'sent');
});

test('cancel refuses', async () => {
  const { calls } = setup();
  const p = calls.send({ sessionId: SID, method: 'GET', target: '/v3/me' }, { by: 'session' });
  await new Promise((r) => setTimeout(r, 10));
  calls.cancel(calls.pending()[0].id);
  const r = await p;
  assert.equal(r.status, 'refused');
});

test('a held call without identity names the default one it will be sent as', async () => {
  const sent = [];
  const calls = createApiCalls({
    stateDir: mkdtempSync(join(tmpdir(), 'claudar-apicalls-')),
    broadcast: () => {},
    apiOf: () => ({ name: 'api', base: 'https://test1.example.com' }),
    send: async (req) => { sent.push(req.as); return fakeSend(req); },
    identityOf: async (_api, _url, as) => as ?? 'admin',
  });
  const p = calls.send({ sessionId: SID, method: 'GET', target: '/v3/me' }, { by: 'session' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.pending()[0].as, 'admin');
  calls.approve(calls.pending()[0].id);
  await p;
  assert.deepEqual(sent, ['admin']);
});

test('a held call shows what will leave, its secrets masked', async () => {
  const { calls } = setup();
  const p = calls.send({ sessionId: SID, method: 'post', target: '/v3/me', headers: { Authorization: 'Bearer s3', 'x-a': 'one' }, body: { item: 'pen' } }, { by: 'session' });
  await new Promise((r) => setTimeout(r, 10));
  const [held] = calls.pending();
  assert.deepEqual(held.headers, { Authorization: '•••', 'x-a': 'one' });
  assert.equal(held.body, '{"item":"pen"}');
  calls.cancel(held.id);
  await p;
});

test('store keeps the last 200', async () => {
  const { calls } = setup({ base: 'http://localhost:8083/api' });
  for (let i = 0; i < 205; i += 1) await calls.send({ sessionId: SID, method: 'GET', target: `/n/${i}` }, { by: 'session' });
  const list = calls.list(SID);
  assert.equal(list.length, 200);
  assert.equal(list[0].url, 'http://localhost:8083/api/n/204');
  assert.equal(list.at(-1).url, 'http://localhost:8083/api/n/5');
});
