import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { hostPolicy, createIdentities, sendCall, maskHeaders } from '../client.mjs';

// A fake API: POST /login answers per `loginMode`, everything else echoes what it received.
async function fakeApi({ loginMode = 'cookie', unauthorizedTimes = 0, body = null, type = 'application/json' } = {}) {
  const seen = { logins: 0, requests: [] };
  let left = unauthorizedTimes;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d)).on('end', () => {
      if (req.url === '/api/login') {
        seen.logins += 1;
        if (loginMode === 'refuse') { res.writeHead(302, { location: '/api/v2/login' }); return res.end(); }
        if (loginMode === 'bearer') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: { token: 'tok-123' } })); }
        res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': ['access_token=AAA; HttpOnly', 'laravel_session=LLL; HttpOnly', 'XSRF-TOKEN=x%3Dy; Path=/', 'other=nope'] });
        return res.end(JSON.stringify({ access_token: 'decoy', data: { csrf_token: 'csrf-body' } }));
      }
      seen.requests.push({ method: req.method, url: req.url, headers: req.headers, body: raw });
      if (left > 0) { left -= 1; res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"message":"Unauthenticated."}'); }
      res.writeHead(200, { 'content-type': type });
      res.end(body ?? JSON.stringify({ ok: true, method: req.method }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  return { base, seen, close: () => new Promise((r) => server.close(r)) };
}

const loginApi = (base, mode) => ({
  name: 'api',
  base,
  identities: {
    kind: 'login',
    login: mode === 'bearer'
      ? { method: 'POST', url: '/login', body: { email: '{user}', password: '{password}' }, token: 'data.token' }
      : mode === 'xsrf-cookie'
        ? { method: 'POST', url: '/login', body: { email: '{user}', password: '{password}' }, cookies: ['access_token', 'laravel_session'], csrf: { cookie: 'XSRF-TOKEN', header: 'X-XSRF-TOKEN' } }
        : { method: 'POST', url: '/login', body: { email: '{user}', password: '{password}' }, cookies: ['access_token', 'laravel_session'], csrf: { body: ['data.csrf_token', 'csrf_token'], header: 'X-CSRF-Token' } },
    credentials: 'creds',
  },
});
const run = async () => JSON.stringify({ admin: { user: 'a@x', password: 'pw-secret' } });

test('hostPolicy', () => {
  const api = { production: ['app.example.com'] };
  assert.equal(hostPolicy('http://localhost:8083/api/x', api), 'local');
  assert.equal(hostPolicy('http://127.0.0.1:9/x', api), 'local');
  assert.equal(hostPolicy('http://api.localhost/x', api), 'local');
  assert.equal(hostPolicy('https://test1.example.com/x', api), 'remote');
  assert.equal(hostPolicy('https://app.example.com/x', api), 'production');
});

test('cookie login carries the session', async () => {
  const f = await fakeApi();
  try {
    const identities = createIdentities({ run });
    const call = await sendCall({ api: loginApi(f.base), method: 'POST', target: '/v3/things', body: { a: 1 } }, { identities });
    assert.equal(call.response.status, 200);
    const sent = f.seen.requests[0];
    assert.equal(sent.headers.cookie, 'access_token=AAA; laravel_session=LLL');
    assert.equal(sent.headers['x-csrf-token'], 'csrf-body');
    assert.equal(sent.headers.authorization, undefined);
    await sendCall({ api: loginApi(f.base, 'xsrf-cookie'), method: 'POST', target: '/v3/things', body: {} }, { identities: createIdentities({ run }) });
    assert.equal(f.seen.requests[1].headers['x-xsrf-token'], 'x=y');
    assert.equal(call.as, 'admin');
    assert.equal(call.url, `${f.base}/v3/things`);
  } finally { await f.close(); }
});

test('bearer login', async () => {
  const f = await fakeApi({ loginMode: 'bearer' });
  try {
    await sendCall({ api: loginApi(f.base, 'bearer'), method: 'GET', target: '/v3/me' }, { identities: createIdentities({ run }) });
    assert.equal(f.seen.requests[0].headers.authorization, 'Bearer tok-123');
    assert.equal(f.seen.requests[0].headers.cookie, undefined);
  } finally { await f.close(); }
});

test('login failure is a refusal', async () => {
  const f = await fakeApi({ loginMode: 'refuse' });
  try {
    await assert.rejects(sendCall({ api: loginApi(f.base), method: 'GET', target: '/v3/me' }, { identities: createIdentities({ run }) }), (e) => e.code === 'login_refused');
    assert.equal(f.seen.requests.length, 0);
  } finally { await f.close(); }
});

test('401 replays login once', async () => {
  const f = await fakeApi({ unauthorizedTimes: 5 });
  try {
    const identities = createIdentities({ run });
    const call = await sendCall({ api: loginApi(f.base), method: 'GET', target: '/v3/me' }, { identities });
    assert.equal(f.seen.logins, 2);
    assert.equal(f.seen.requests.length, 2);
    assert.equal(call.response.status, 401);
  } finally { await f.close(); }
});

test('non json body is kept as text', async () => {
  const f = await fakeApi({ body: '<html>oops</html>', type: 'text/html' });
  try {
    const call = await sendCall({ api: { name: 'api', base: f.base }, method: 'GET', target: '/x' }, { identities: createIdentities({ run }) });
    assert.equal(call.response.isJson, false);
    assert.equal(call.response.body, '<html>oops</html>');
    assert.equal(call.response.size, 17);
  } finally { await f.close(); }
});

test('masked headers', async () => {
  const f = await fakeApi();
  try {
    const call = await sendCall({ api: loginApi(f.base), method: 'POST', target: '/v3/things', body: { a: 1 } }, { identities: createIdentities({ run }) });
    const text = JSON.stringify(call);
    for (const secret of ['AAA', 'LLL', 'csrf-body', 'pw-secret']) assert.equal(text.includes(secret), false, secret);
    assert.equal(call.request.headers.cookie, '•••');
    assert.deepEqual(maskHeaders({ Authorization: 'Bearer z', 'X-Other': '1' }), { Authorization: '•••', 'X-Other': '1' });
  } finally { await f.close(); }
});

test('identity headers go only to the api origin, never to another absolute url', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, headers: init.headers }); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const identities = { defaultName: async () => 'admin', headersFor: async () => ({ cookie: 'access_token=t', 'X-CSRF-Token': 'c' }), forget: () => {} };
  const api = { name: 'api', base: 'http://localhost:8083/api', identities: { kind: 'login' } };
  await sendCall({ api, target: '/v3/me' }, { identities, fetchImpl });
  await sendCall({ api, target: 'http://localhost:8083/api/v3/me' }, { identities, fetchImpl });
  const leaked = await sendCall({ api, target: 'http://localhost:9999/x' }, { identities, fetchImpl });
  assert.equal(seen[0].headers.cookie, 'access_token=t');
  assert.equal(seen[1].headers.cookie, 'access_token=t');
  assert.equal(seen[2].headers.cookie, undefined);
  assert.equal(seen[2].headers['X-CSRF-Token'], undefined);
  assert.equal(leaked.as, null);
});

test('production covers the listed hosts, their subdomains and a trailing dot', () => {
  const api = { production: ['api.acme.app', 'acme.app'] };
  assert.equal(hostPolicy('https://api.acme.app./v3', api), 'production');
  assert.equal(hostPolicy('https://admin.acme.app/x', api), 'production');
  assert.equal(hostPolicy('https://api.test1-acme.app/x', api), 'remote');
  assert.equal(hostPolicy('https://notacme.app/x', api), 'remote');
});

test('a credentials command that prints no JSON is refused without quoting its output', async () => {
  const identities = createIdentities({ run: async () => 'user=admin\npassword=hunter2\n', fetchImpl: async () => { throw new Error('no call'); } });
  const api = { name: 'api', base: 'http://localhost:1', identities: { kind: 'login', credentials: 'x', login: { url: '/login', body: {} } } };
  await assert.rejects(identities.headersFor(api, 'admin'), (err) => !/user=|hunter2|password=/.test(err.message) && /did not print JSON/.test(err.message));
});

test('a bearer-file api keeps its token on its own origin', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push(init.headers); return new Response('{}', { status: 200 }); };
  const identities = createIdentities({ run: async () => '{}' });
  const dir = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'tok-'));
  (await import('node:fs')).writeFileSync(`${dir}/t`, 'tok\n');
  const api = { name: 'gl', base: 'https://gitlab.example/api', identities: { kind: 'bearer-file', file: `${dir}/t` } };
  await sendCall({ api, target: '/user' }, { identities, fetchImpl });
  await sendCall({ api, target: 'https://elsewhere.example/x' }, { identities, fetchImpl });
  assert.equal(seen[0].authorization, 'Bearer tok');
  assert.equal(seen[1].authorization, undefined);
});

test('a stored call keeps the headers its caller passed, apart from the identity', async () => {
  const api = await fakeApi();
  try {
    const identities = { defaultName: async () => 'admin', headersFor: async () => ({ authorization: 'Bearer t' }), forget() {} };
    const call = await sendCall({ api: { name: 'a', base: api.base }, target: '/me', headers: { 'x-a': 'one', 'X-Api-Key': 'k' } }, { identities });
    assert.deepEqual(call.request.own, { 'x-a': 'one', 'X-Api-Key': '•••' });
    assert.equal(call.request.headers.authorization, '•••');
  } finally { await api.close(); }
});

test('a challenge header is not a secret', () => {
  assert.deepEqual(maskHeaders({ 'www-authenticate': 'Bearer', 'x-auth-token': 't' }), { 'www-authenticate': 'Bearer', 'x-auth-token': '•••' });
});
