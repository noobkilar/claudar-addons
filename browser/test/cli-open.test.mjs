import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/claudar-open', import.meta.url));

function stateWithSecret() {
  const state = mkdtempSync(join(tmpdir(), 'claudar-open-'));
  mkdirSync(join(state, 'claudar'));
  writeFileSync(join(state, 'claudar', 'secret'), 's3cret');
  return state;
}

async function fakeClaudar(status, answer) {
  const seen = [];
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/ping') {
      const proof = createHmac('sha256', 's3cret').update(`ping:${searchParams.get('nonce')}`).digest('hex');
      return res.writeHead(200).end(JSON.stringify({ proof }));
    }
    let raw = '';
    req.on('data', (d) => (raw += d)).on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, seen, close: () => new Promise((r) => server.close(r)) };
}

const run = (args, env, cwd) => new Promise((resolve) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...process.env, ...env }, cwd }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
});

test('open prints the resolved url, exit 0', async () => {
  const c = await fakeClaudar(200, { page: { url: 'http://localhost:8087/employees', isFramable: true } });
  const cwd = mkdtempSync(join(tmpdir(), 'cwd-'));
  try {
    const r = await run(['/employees', '--title', 'Liste', '--note', 'le bouton en bas'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret(), CLAUDE_CODE_SESSION_ID: 'sid-1' }, cwd);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, 'shown in Claudar: http://localhost:8087/employees\n');
    const sent = c.seen[0];
    assert.equal(sent.url, '/x/browser/open');
    assert.equal(sent.headers['x-claudar-secret'], 's3cret');
    assert.deepEqual(sent.body, { sessionId: 'sid-1', target: '/employees', title: 'Liste', note: 'le bouton en bas', cwd });
  } finally { await c.close(); }
});

test('a page that refuses framing says so', async () => {
  const c = await fakeClaudar(200, { page: { url: 'https://claude.ai/x', isFramable: false } });
  try {
    const r = await run(['https://claude.ai/x'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /not framable, the developer gets a Chrome button/);
  } finally { await c.close(); }
});

test('a refused target exits 2 with the reason', async () => {
  const c = await fakeClaudar(400, { error: 'no_storybook', why: 'no browser.storybook in the profile' });
  try {
    const r = await run(['story:a'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /no browser\.storybook/);
  } finally { await c.close(); }
});

test('not running exits 2', async () => {
  const r = await run(['/x'], { CLAUDAR_PORT: '1', XDG_STATE_HOME: stateWithSecret() });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /not running/);
  const none = await run(['/x'], { XDG_STATE_HOME: mkdtempSync(join(tmpdir(), 'empty-')) });
  assert.equal(none.code, 2);
});

test('an addon that is off or not installed exits 2 and says so', async () => {
  const c = await fakeClaudar(404, { code: 'not_found' });
  try {
    const r = await run(['/employees'], { CLAUDAR_PORT: String(c.port), XDG_STATE_HOME: stateWithSecret() });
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
    const r = await run(['/x'], { CLAUDAR_PORT: String(server.address().port), CLAUDAR_STATE_DIR: '', XDG_STATE_HOME: stateWithSecret() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /does not answer as your Claudar/);
    assert.equal(seen.length, 1);
    assert.match(seen[0].url, /^\/api\/ping\?nonce=/);
    assert.equal(seen[0].headers['x-claudar-secret'], undefined);
  } finally { await new Promise((r) => server.close(r)); }
});
