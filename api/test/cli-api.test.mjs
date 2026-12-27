import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/claudar-api', import.meta.url));

function stateWithSecret() {
  const state = mkdtempSync(join(tmpdir(), 'claudar-cli-'));
  mkdirSync(join(state, 'claudar'));
  writeFileSync(join(state, 'claudar', 'secret'), 's3cret');
  return state;
}

async function fakeClaudar(answer, status = 200) {
  const seen = [];
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/ping') {
      const proof = createHmac('sha256', 's3cret').update(`ping:${searchParams.get('nonce')}`).digest('hex');
      return res.writeHead(200).end(JSON.stringify({ proof }));
    }
    let raw = '';
    req.on('data', (d) => (raw += d)).on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer(req)));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, seen, close: () => new Promise((r) => server.close(r)) };
}

const run = (args, env) => new Promise((resolve) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...process.env, ...env } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
});

const callOf = (status, body) => ({ status: 'sent', call: { api: 'api', as: 'admin', method: 'GET', url: 'http://localhost:8083/api/v3/me', response: { status, statusText: status === 200 ? 'OK' : 'Not Found', ms: 12, body, isJson: true, size: body.length } } });

test('send prints status and body, exit 0', async () => {
  const c = await fakeClaudar(() => callOf(200, '{"id":1,"name":"Ada"}'));
  try {
    const r = await run(['send', 'GET', '/v3/me', '--as', 'admin', '--header', 'X-A: 1'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret(), CLAUDE_CODE_SESSION_ID: 'sid-1' });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /^200 OK · 12 ms · api as admin/);
    assert.match(r.stdout, /"name": "Ada"/);
    const sent = c.seen[0];
    assert.equal(sent.url, '/x/api/send');
    assert.equal(sent.headers['x-claudar-secret'], 's3cret');
    assert.deepEqual({ method: sent.body.method, target: sent.body.target, as: sent.body.as, sessionId: sent.body.sessionId, headers: sent.body.headers }, { method: 'GET', target: '/v3/me', as: 'admin', sessionId: 'sid-1', headers: { 'X-A': '1' } });
  } finally { await c.close(); }
});

test('404 exits 1', async () => {
  const c = await fakeClaudar(() => callOf(404, '{"message":"no"}'));
  try {
    const r = await run(['send', 'GET', '/v3/x'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 1);
  } finally { await c.close(); }
});

test('not running exits 2', async () => {
  const c = await fakeClaudar(() => ({}));
  const port = c.port;
  await c.close();
  const r = await run(['send', 'GET', '/v3/x'], { CLAUDAR_PORT: String(port), XDG_STATE_HOME: stateWithSecret() });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /not running/);
});

test('long body is cut at 200 lines', async () => {
  const big = JSON.stringify(Array.from({ length: 300 }, (_, i) => i));
  const c = await fakeClaudar(() => callOf(200, big));
  try {
    const r = await run(['send', 'GET', '/v3/list'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
    const lines = r.stdout.trimEnd().split('\n');
    assert.equal(lines.length, 1 + 200 + 1);
    assert.match(lines.at(-1), /… \(302 lines, \d+ bytes in all\)/);
  } finally { await c.close(); }
});

test('refused exits 2 with the reason', async () => {
  const c = await fakeClaudar(() => ({ status: 'refused', why: 'POST on a production host is refused' }));
  try {
    const r = await run(['send', 'POST', 'https://app.example.com/x', '--body', '{"a":1}'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /production/);
    assert.deepEqual(c.seen[0].body.body, { a: 1 });
  } finally { await c.close(); }
});

test('an addon that is off or not installed exits 2 and says so', async () => {
  const c = await fakeClaudar(() => ({ code: 'not_found' }), 404);
  try {
    const r = await run(['send', 'GET', '/v3/me'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /off or not installed/);
  } finally { await c.close(); }
});

test('a server that cannot prove it holds the secret is never sent it', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"status":"sent","proof":"0"}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await run(['send', 'GET', '/v3/me'], { CLAUDAR_PORT: String(server.address().port), CLAUDAR_STATE_DIR: '', XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /does not answer as your Claudar/);
    assert.equal(seen.length, 1);
    assert.match(seen[0].url, /^\/api\/ping\?nonce=/);
    assert.equal(seen[0].headers['x-claudar-secret'], undefined);
  } finally { await new Promise((r) => server.close(r)); }
});
