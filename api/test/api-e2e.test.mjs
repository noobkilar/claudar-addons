import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { host } from '../../effects/test/host.mjs';

const { boot, write, until, SID } = await import(host('test/addons-api-rig.mjs'));
const ADDON = fileURLToPath(new URL('..', import.meta.url));
import { createDemoApi, demoApiProfile } from './demo-api.mjs';

let rig, base, far, farBase, logins = 0, valid = null;
const seen = [];
const handler = (req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const path = req.url.split('?')[0];
    seen.push({ method: req.method, path, headers: req.headers, body });
    const send = (status, json, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(typeof json === 'string' ? json : JSON.stringify(json)); };
    if (path === '/login') {
      const given = JSON.parse(body);
      if (given.password !== 'pw-1') return send(401, {});
      logins += 1; valid = `tok-${logins}`;
      return send(200, { token: valid, csrf: 'csrf-1' }, { 'set-cookie': [`sid=${valid}; Path=/`, 'other=x'] });
    }
    if (path === '/me') return req.headers.authorization === `Bearer ${valid}` || req.headers.cookie === `sid=${valid}` ? send(200, { who: 'ada', csrf: req.headers['x-csrf'] ?? null }) : send(401, { why: 'expired' });
    if (path === '/redirect') return send(302, {}, { location: farBase + '/echo' });
    if (path === '/boom') return send(500, { why: 'boom' });
    if (path === '/text') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('plain\nlines'); }
    if (path === '/long') return send(200, Array.from({ length: 500 }, (_, i) => i));
    if (path === '/secret-answer') return send(200, {}, { 'set-cookie': 'sid=zzz', authorization: 'Bearer zzz' });
    return path.startsWith('/echo') || path.startsWith('/orders') ? send(req.method === 'POST' ? 201 : 200, { method: req.method, url: req.url, body, authorization: Boolean(req.headers.authorization) }) : send(404, { why: 'no route' });
  });
};
const cli = (...args) => new Promise((r) => execFile(process.execPath, [join(ADDON, 'bin/claudar-api'), ...args], { env: { ...rig.env, CLAUDE_CODE_SESSION_ID: SID }, maxBuffer: 1 << 24 }, (e, out, err) => r({ code: e?.code ?? 0, out, err })));
const calls = async () => (await rig.req('GET', `/x/api/calls?sessionId=${SID}`)).json.calls;
// What a browser sends from Claudar's page: the access cookie and its fetch metadata.
const page = async (path, body, headers = {}) => {
  const code = readFileSync(join(rig.home, '.local/state/claudar/access-code'), 'utf8').trim();
  const login = await rig.req('POST', '/', { raw: `code=${code}`, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  return rig.req('POST', path, { body, headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', cookie, ...headers } });
};

before(async () => {
  const local = createServer(handler), remote = createServer(handler);
  await new Promise((r) => local.listen(0, '127.0.0.1', r));
  await new Promise((r) => remote.listen(0, '127.0.0.2', r));
  far = [local, remote];
  base = `http://127.0.0.1:${local.address().port}`; farBase = `http://127.0.0.2:${remote.address().port}`;
  rig = await boot();
  cpSync(ADDON, join(rig.addons, 'api'), { recursive: true });
  const doc = { openapi: '3.0.0', paths: { '/orders/{id}': { get: { summary: 'Read one order', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'the order' } } } }, '/orders': { post: { summary: 'Create an order', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, responses: { 201: { description: 'created' } } } } }, components: { schemas: { Order: { type: 'object', properties: { item: { type: 'string' } } } } } };
  write(rig.home, { 'openapi.json': doc, 'token': 'file-token\n' });
  const login = (extra) => ({ kind: 'login', credentials: `echo '{"admin":{"user":"ada","password":"pw-1"},"bad":{"user":"x","password":"no"}}'`, login: { url: '/login', body: { user: '{user}', password: '{password}' }, ...extra } });
  write(rig.home, { '.config/claudar/profile.json': { apis: { default: 'plain', list: {
    plain: { base, openapi: '~/openapi.json', production: ['prod.test'] },
    nodoc: { base, generate: 'make openapi' },
    bearer: { base, identities: { kind: 'bearer-file', file: '~/token' } },
    nofile: { base, identities: { kind: 'bearer-file', file: '~/absent' } },
    token: { base, identities: login({ token: 'token' }) },
    cookie: { base, identities: login({ cookies: ['sid'], csrf: { body: 'csrf', header: 'X-CSRF' } }) },
    badcreds: { base, identities: { kind: 'login', credentials: 'echo hunter2', login: { url: '/login' } } },
    remote: { base: farBase },
  } } } });
  await rig.start();
});
after(async () => { await rig?.close(); far?.forEach((s) => s.close()); });

test('CLI send: verbs, body, headers, statuses, exit codes', async () => {
  const get = await cli('send', 'GET', '/echo?a=1');
  assert.equal(get.code, 0, get.err); assert.match(get.out, /^200 OK · \d+ ms · plain\n/);
  const post = await cli('send', 'post', '/echo', '--body', '{"item":"book"}', '--header', 'x-a: b:c');
  assert.equal(post.code, 0, post.err); assert.equal(seen.at(-1).body, '{"item":"book"}'); assert.equal(seen.at(-1).headers['x-a'], 'b:c'); assert.equal(seen.at(-1).headers['content-type'], 'application/json');
  write(rig.home, { 'body.json': '{"from":"file"}' });
  await cli('send', 'PUT', '/echo', '--body', `@${join(rig.home, 'body.json')}`); assert.equal(seen.at(-1).body, '{"from":"file"}');
  await cli('send', 'PATCH', '/echo', '--body', 'raw text'); assert.equal(seen.at(-1).body, 'raw text');
  for (const [path, status] of [['/nope', 404], ['/boom', 500], ['/redirect', 302]]) { const r = await cli('send', 'GET', path); assert.equal(r.code, 1, path); assert.ok(r.out.startsWith(String(status)), r.out); }
  assert.match((await cli('send', 'GET', '/text')).out, /plain\nlines/);
  assert.match((await cli('send', 'GET', '/long')).out, /… \(\d+ lines/);
  assert.equal((await cli('send', 'GET', base + '/echo/full')).code, 0);
});

test('CLI send: refusals exit 2 with a reason', async () => {
  for (const args of [['send', 'GET'], ['send', 'GET', '/x', '--api', 'nope'], ['send', 'GET', '/x', '--header', 'bad'], ['nothing'], ['send', 'GET', 'http://127.0.0.1:1/x']]) {
    const r = await cli(...args);
    assert.equal(r.code, 2, `${args.join(' ')} -> ${r.code} ${r.out}${r.err}`); assert.ok(r.err.trim().length > 5);
  }
});

test('identities: bearer file, login by token, login by cookie and CSRF, relogin on 401', async () => {
  await cli('send', 'GET', '/echo', '--api', 'bearer'); assert.equal(seen.at(-1).headers.authorization, 'Bearer file-token');
  assert.match((await cli('send', 'GET', '/echo', '--api', 'nofile')).err, /no token file/);
  let r = await cli('send', 'GET', '/me', '--api', 'token', '--as', 'admin'); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /as admin/);
  const n = logins; await cli('send', 'GET', '/me', '--api', 'token'); assert.equal(logins, n, 'session reused, first identity by default');
  valid = 'revoked'; r = await cli('send', 'GET', '/me', '--api', 'token'); assert.equal(r.code, 0, r.out); assert.equal(logins, n + 1, 'logged in again');
  r = await cli('send', 'GET', '/me', '--api', 'cookie'); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /csrf-1/);
  assert.match((await cli('send', 'GET', '/me', '--api', 'token', '--as', 'nobody')).err, /no identity/);
  assert.match((await cli('send', 'GET', '/me', '--api', 'token', '--as', 'bad')).err, /refused: 401/);
  const creds = await cli('send', 'GET', '/me', '--api', 'badcreds'); assert.match(creds.err, /did not print JSON/); assert.ok(!creds.err.includes('hunter2'));
});

test('identities never leave their own origin, secrets are masked everywhere', async () => {
  await cli('send', 'GET', `http://localhost:${new URL(base).port}/echo`, '--api', 'bearer');
  assert.equal(seen.at(-1).headers.authorization, undefined);
  await cli('send', 'GET', '/secret-answer', '--api', 'bearer', '--header', 'Cookie: mine=1');
  const all = JSON.stringify(await calls());
  for (const secret of ['file-token', 'tok-', 'pw-1', 'zzz', 'mine=1', 'hunter2']) assert.ok(!all.includes(`Bearer ${secret}`) && !all.includes(`"${secret}`), secret);
  assert.ok((await calls())[0].request.headers.authorization === '•••');
});

test('doc and find', async () => {
  assert.match((await cli('find', 'order')).out, /GET +\/orders\/\{id\} +Read one order/);
  assert.equal((await cli('find', 'zzz')).code, 1);
  const sheet = await cli('doc', 'GET', '/orders/12'); assert.equal(sheet.code, 0, sheet.err); assert.match(sheet.out, /id \(path, required\) integer/);
  assert.match((await cli('doc', 'POST', '/orders')).out, /"item"/);
  assert.equal((await cli('doc', 'GET', '/unknown')).code, 1);
  assert.match((await cli('doc', 'GET', '/x', '--api', 'nodoc')).err, /make openapi/);
});

test('outside localhost: waits for the click, approve sends, cancel does not; production writes refused', async () => {
  const held = async () => (await rig.req('GET', '/x/api/pending')).json;
  for (const [route, code] of [['/x/api/approve', 0], ['/x/api/cancel', 2]]) {
    const n = seen.length;
    const running = cli('send', 'GET', '/echo/far', '--api', 'remote');
    await until(async () => (await held()).length === 1);
    assert.equal(seen.length, n, 'nothing sent before the click');
    const id = (await held())[0].id;
    const forged = await rig.req('POST', route, { body: { id } });
    assert.equal(forged.status, 403, 'a curl cannot click');
    const scripted = await fetch(rig.origin + route, { method: 'POST', headers: { 'x-claudar-secret': rig.secret, origin: rig.origin }, body: JSON.stringify({ id }) });
    assert.equal(scripted.status, 403, 'a Node fetch cannot click');
    assert.equal((await page(route, { id }, { cookie: 'claudar_access=nope' })).status, 403, 'no access cookie, no click');
    assert.equal((await page(route, { id }, { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await held()).length, 1);
    await page(route, { id });
    const r = await running;
    assert.equal(r.code, code, r.out + r.err); if (code) assert.match(r.err, /did not send/);
    assert.equal(seen.length, n + (code === 0 ? 1 : 0));
  }
  const prod = await cli('send', 'POST', 'https://api.prod.test./orders');
  assert.equal(prod.code, 2); assert.match(prod.err, /production host/);
});

test('page routes: list, identities, developer call, history per session, switch off', async () => {
  assert.equal((await rig.req('GET', '/x/api/list')).json.default, 'plain');
  assert.deepEqual((await rig.req('GET', '/x/api/identities?api=token')).json.names, ['admin', 'bad']);
  const mine = await page('/x/api/send', { sessionId: SID, by: 'developer', method: 'GET', target: '/echo/mine' });
  assert.equal(mine.json.call.by, 'developer'); assert.equal((await calls())[0].url, base + '/echo/mine');
  const forged = await rig.req('POST', '/x/api/send', { body: { sessionId: SID, by: 'developer', method: 'GET', target: '/echo' } });
  assert.equal(forged.json.call.by, 'session', 'a curl cannot pass for the developer');
  assert.equal((await rig.req('POST', '/x/api/send', { body: {} })).status, 400);
  assert.deepEqual((await rig.req('GET', '/x/api/calls?sessionId=../x')).json.calls, []);
  await rig.switch('api', false);
  const off = await cli('send', 'GET', '/echo'); assert.equal(off.code, 2); assert.match(off.err, /Settings/);
  await rig.switch('api', true);
});

test('the demo API: identities, rights and documentation', async () => {
  const demo = createDemoApi();
  await new Promise((r) => demo.listen(0, '127.0.0.1', r));
  far.push(demo);
  write(rig.home, { '.config/claudar/profile.json': { apis: { list: { demo: demoApiProfile(`http://127.0.0.1:${demo.address().port}`) } } } });
  await rig.stop(); await rig.start();
  const made = await cli('send', 'POST', '/orders', '--api', 'demo', '--as', 'admin', '--body', '{"item":"pen"}');
  assert.equal(made.code, 0, made.out + made.err); assert.match(made.out, /201 Created .* demo as admin/);
  const denied = await cli('send', 'POST', '/orders', '--api', 'demo', '--as', 'client', '--body', '{"item":"pen"}');
  assert.equal(denied.code, 1); assert.match(denied.out, /^403/);
  assert.match((await cli('doc', 'DELETE', '/orders/2', '--api', 'demo')).out, /Delete an order/);
  assert.equal((await cli('send', 'DELETE', '/orders/2', '--api', 'demo', '--as', 'admin')).code, 0);
});

test('no declared API: a full localhost URL is sent, without identity', async () => {
  write(rig.home, { '.config/claudar/profile.json': {} });
  await rig.stop(); await rig.start();
  const bare = await cli('send', 'GET', `${base}/echo`);
  assert.equal(bare.code, 0, bare.err); assert.match(bare.out, /^200 OK · \d+ ms\n/);
  assert.equal(seen.at(-1).headers.authorization, undefined);
  const tab = await page('/x/api/send', { sessionId: SID, by: 'developer', method: 'GET', target: `${base}/echo` });
  assert.equal(tab.json.status, 'sent'); assert.equal(tab.json.call.api, null);
});

test('no declared API: anything else is still refused', async () => {
  for (const args of [['send', 'GET', '/echo'], ['send', 'GET', `${farBase}/echo`], ['send', 'GET', `${base}/echo`, '--api', 'nope']]) {
    const r = await cli(...args);
    assert.equal(r.code, 2, args.join(' ')); assert.match(r.err, /apis/);
  }
  assert.match((await cli('find', 'order')).err, /no API declared/);
  assert.match((await cli('doc', 'GET', '/orders/1')).err, /no API declared/);
  assert.deepEqual((await rig.req('GET', '/x/api/identities')).json, { api: null, names: [] });
  const sheet = await rig.req('GET', `/x/api/doc?method=GET&path=${encodeURIComponent(`${base}/echo`)}`);
  assert.equal(sheet.status, 200); assert.equal(sheet.json.missing, true);
});

test('an unfilled {param} is refused before anything leaves', async () => {
  const n = seen.length;
  const r = await cli('send', 'GET', `${base}/orders/{id}`);
  assert.equal(r.code, 2); assert.match(r.err, /fill \{id\}/);
  assert.equal(seen.length, n);
  assert.equal((await cli('send', 'GET', `${base}/echo?q={raw}`)).code, 0, 'braces in the query are data');
});

test('an unreachable server says why', async () => {
  const r = await cli('send', 'GET', 'http://127.0.0.1:1/x');
  assert.equal(r.code, 2); assert.match(r.err, /fetch failed: .*(ECONNREFUSED|bad port)/);
});
