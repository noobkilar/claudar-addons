// The calls a session (or the developer) sends through the API client, kept per session. A session's call
// to a host that is not local waits for the developer's click; a write to a production host is refused.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { hostPolicy, maskHeaders, textBodyOf, urlOf } from './client.mjs';

const DEFAULT_TIMEOUT_MS = 4 * 60_000; // under node:http's 5 min request timeout
const KEPT = 200;
const SESSION_ID = /^[0-9a-f-]{36}$/;
const PATH_PARAM = /\{[^/{}]+\}/;

const isLocalUrl = (target) => /^https?:\/\//.test(target) && URL.canParse(target) && hostPolicy(target) === 'local';

export function createApiCalls({ stateDir, broadcast, apiOf, send, identityOf = async (_api, _url, as) => as, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const dir = join(stateDir, 'apicalls');
  const held = new Map();
  // A full localhost URL needs no declared API: it goes without identity.
  function apiFor({ api: name, target }) {
    try { return apiOf(name); } catch (err) {
      if (name || err.code !== 'no_api' || !isLocalUrl(target)) throw err;
      return { name: null };
    }
  }
  const publicHeld = (h) => ({ id: h.id, sessionId: h.sessionId, at: h.at, api: h.api.name, method: h.method, url: h.url, as: h.as ?? null, headers: maskHeaders(h.headers), body: textBodyOf(h.method, h.body) ?? null });
  const pending = () => [...held.values()].map(publicHeld);
  const fileOf = (sessionId) => join(dir, `${sessionId}.jsonl`);

  function store(sessionId, call) {
    if (!SESSION_ID.test(String(sessionId ?? ''))) return;
    mkdirSync(dir, { recursive: true });
    const file = fileOf(sessionId);
    appendFileSync(file, `${JSON.stringify(call)}\n`);
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    if (lines.length > KEPT) writeFileSync(file, `${lines.slice(-KEPT).join('\n')}\n`);
    broadcast('apicalls', { sessionId, call });
  }

  async function sendNow(req, api) {
    try {
      const call = { ...(await send({ api, method: req.method, target: req.target, body: req.body, headers: req.headers, as: req.as })), by: req.by };
      store(req.sessionId, call);
      return { status: 'sent', call };
    } catch (err) {
      const call = { id: randomUUID(), at: new Date().toISOString(), api: api.name, method: req.method, url: urlOf(api, req.target), as: req.as ?? null, by: req.by, request: { headers: maskHeaders(req.headers), own: maskHeaders(req.headers), body: textBodyOf(req.method, req.body) ?? null }, response: null, error: [err.message ?? String(err), err.cause?.message || err.cause?.code].filter(Boolean).join(': ') };
      store(req.sessionId, call);
      return { status: 'error', code: err.code ?? null, why: call.error, call };
    }
  }

  function settle(id, approved) {
    const h = held.get(id);
    if (!h) return false;
    held.delete(id);
    clearTimeout(h.timer);
    broadcast('apicalls-pending', pending());
    h.resolve(approved);
    return true;
  }

  return {
    pending,
    approve: (id) => settle(id, true),
    cancel: (id) => settle(id, false),
    list(sessionId) {
      if (!SESSION_ID.test(String(sessionId ?? '')) || !existsSync(fileOf(sessionId))) return [];
      return readFileSync(fileOf(sessionId), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
    },
    async send(input, { by }) {
      const api = apiFor(input);
      const req = { ...input, method: String(input.method ?? 'GET').toUpperCase(), by };
      const url = urlOf(api, req.target);
      const unfilled = String(req.target).split(/[?#]/)[0].match(PATH_PARAM)?.[0];
      if (unfilled) return { status: 'refused', why: `fill ${unfilled} in the path before sending` };
      const policy = hostPolicy(url, api);
      if (policy === 'production' && req.method !== 'GET') return { status: 'refused', why: `${req.method} on a production host (${new URL(url).hostname}) is refused` };
      if (by === 'session' && policy !== 'local') {
        // The card names who the call leaves as; a failing credentials command is reported by the send.
        req.as = await identityOf(api, url, req.as).catch(() => req.as);
        const id = randomBytes(8).toString('hex');
        const approved = await new Promise((resolve) => {
          const timer = setTimeout(() => settle(id, false), timeoutMs);
          held.set(id, { id, sessionId: req.sessionId ?? null, at: new Date().toISOString(), api, method: req.method, url, as: req.as, headers: req.headers, body: req.body, timer, resolve });
          broadcast('apicalls-pending', pending());
        });
        if (!approved) return { status: 'refused', why: 'The developer did not send it (cancelled or no answer in 4 min)' };
      }
      return sendNow(req, api);
    },
  };
}
