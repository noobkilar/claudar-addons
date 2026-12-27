// The API client's engine: who a call is sent as, and the call itself. Credentials and sessions
// stay in this process's memory; a call that leaves it carries its secret headers masked.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expandHome } from './home.mjs';

const SECRET_HEADER = /auth|cookie|token|secret|passw|api[-_]?key|[cx]srf/i;
// A challenge, not a credential.
const SHOWN_HEADERS = new Set(['www-authenticate', 'proxy-authenticate']);
const MASK = '•••';
const MAX_KEPT_BODY = 2 * 1024 * 1024;
const LOGIN_TIMEOUT_MS = 15_000;
const CALL_TIMEOUT_MS = 60_000;

export function hostPolicy(url, api = {}) {
  const host = new URL(url).hostname.replace(/\.$/, '');
  // A listed host covers its subdomains: an unlisted production subdomain must never be one click away.
  if ((api.production ?? []).some((h) => host === h || host.endsWith(`.${h}`))) return 'production';
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost')) return 'local';
  return 'remote';
}

export const maskHeaders = (headers = {}) =>
  Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, SECRET_HEADER.test(k) && !SHOWN_HEADERS.has(k.toLowerCase()) ? MASK : v]));

export function textBodyOf(method, body) {
  if (body == null || method === 'GET' || method === 'HEAD') return undefined;
  return typeof body === 'string' ? body : JSON.stringify(body);
}

export function urlOf(api, target) {
  if (/^https?:\/\//.test(target)) return target;
  return `${String(api.base ?? '').replace(/\/+$/, '')}/${String(target).replace(/^\/+/, '')}`;
}

const runShell = (command) => new Promise((resolve, reject) => {
  execFile('sh', ['-c', command], { timeout: LOGIN_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

const fill = (template, values) => JSON.parse(JSON.stringify(template ?? {}), (_, v) => (typeof v === 'string' ? v.replace(/\{(user|password)\}/g, (_m, k) => values[k] ?? '') : v));
const pathGet = (obj, path) => String(path).split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
const refused = (code, message) => Object.assign(new Error(message), { code });

export function createIdentities({ run = runShell, fetchImpl = (...a) => fetch(...a) } = {}) {
  const credentials = new Map();
  const sessions = new Map();

  async function credentialsOf(api) {
    const command = api.identities?.credentials;
    if (!command) return {};
    if (!credentials.has(api.name)) {
      credentials.set(api.name, run(command).then((out) => JSON.parse(out)).catch((err) => {
        credentials.delete(api.name);
        // JSON.parse quotes the start of what it read, which is a secret here.
        const why = err instanceof SyntaxError ? 'did not print JSON' : `failed: ${String(err.message).split('\n')[0]}`;
        throw refused('no_credentials', `the credentials command of « ${api.name} » ${why}`);
      }));
    }
    return credentials.get(api.name);
  }

  async function login(api, as) {
    const conf = api.identities.login;
    const creds = (await credentialsOf(api))[as];
    if (!creds) throw refused('unknown_identity', `no identity « ${as} » for « ${api.name} »`);
    const res = await fetchImpl(urlOf(api, conf.url), {
      method: conf.method ?? 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(fill(conf.body, creds)),
      signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
    });
    const text = await res.text();
    if (res.status !== 200) throw refused('login_refused', `login as « ${as} » refused: ${res.status}`);
    if (conf.token) {
      const token = pathGet(JSON.parse(text), conf.token);
      if (!token) throw refused('login_refused', `login as « ${as} » gave no token at ${conf.token}`);
      return { authorization: `Bearer ${token}` };
    }
    const pairs = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]);
    const cookie = pairs.filter((p) => (conf.cookies ?? []).includes(p.split('=')[0])).join('; ');
    // A CSRF token from the login answer's body or from a cookie, sent on every call as the SPA does.
    let csrf = null;
    if (conf.csrf?.body) {
      const parsed = (() => { try { return JSON.parse(text); } catch { return {}; } })();
      csrf = [conf.csrf.body].flat().map((p) => pathGet(parsed, p)).find(Boolean) ?? null;
    } else if (conf.csrf?.cookie) {
      const pair = pairs.find((p) => p.split('=')[0] === conf.csrf.cookie);
      csrf = pair ? decodeURIComponent(pair.slice(pair.indexOf('=') + 1)) : null;
    }
    return { ...(cookie ? { cookie } : {}), ...(csrf && conf.csrf?.header ? { [conf.csrf.header.toLowerCase()]: csrf } : {}) };
  }

  return {
    async names(api) {
      if (api.identities?.kind !== 'login') return [];
      return Object.keys(await credentialsOf(api));
    },
    async defaultName(api) {
      return api.identities?.kind === 'login' ? Object.keys(await credentialsOf(api))[0] ?? null : null;
    },
    async headersFor(api, as) {
      const kind = api.identities?.kind ?? 'none';
      if (kind === 'none') return {};
      if (kind === 'bearer-file') {
        let token;
        try { token = readFileSync(expandHome(api.identities.file), 'utf8').trim(); } catch {
          throw refused('no_token', `no token file for « ${api.name} »: create it with claudar-secret ask "<label>" ${api.identities.file}`);
        }
        return { authorization: `Bearer ${token}` };
      }
      const key = `${api.name}\u0000${as}`;
      if (!sessions.has(key)) sessions.set(key, login(api, as).catch((err) => { sessions.delete(key); throw err; }));
      return sessions.get(key);
    },
    forget(api, as) { sessions.delete(`${api.name}\u0000${as}`); },
  };
}

// The identities belong to the API's own origin: an absolute URL elsewhere goes without them.
const isApiOriginOf = (api, url) => { try { return new URL(url).origin === new URL(api.base).origin; } catch { return false; } };

export async function identityFor(api, url, as, identities) {
  return isApiOriginOf(api, url) ? as ?? (await identities.defaultName(api)) : null;
}

async function once({ url, method, body, headers }, fetchImpl) {
  const started = Date.now();
  const res = await fetchImpl(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  const text = await res.text();
  const ms = Date.now() - started;
  let isJson = false;
  if (/json/i.test(res.headers.get('content-type') ?? '') || /^\s*[[{]/.test(text)) {
    try { JSON.parse(text); isJson = true; } catch {}
  }
  const size = Buffer.byteLength(text);
  return {
    status: res.status,
    statusText: res.statusText,
    ms,
    headers: maskHeaders(Object.fromEntries(res.headers.entries())),
    body: size > MAX_KEPT_BODY ? text.slice(0, MAX_KEPT_BODY) : text,
    isCut: size > MAX_KEPT_BODY,
    isJson,
    size,
  };
}

export async function sendCall({ api, method = 'GET', target, body = null, headers = {}, as = null }, { identities, fetchImpl = (...a) => fetch(...a) }) {
  const verb = String(method).toUpperCase();
  const url = urlOf(api, target);
  const isApiOrigin = isApiOriginOf(api, url);
  const identity = await identityFor(api, url, as, identities);
  const textBody = textBodyOf(verb, body);
  const base = { accept: 'application/json', ...(textBody !== undefined ? { 'content-type': 'application/json' } : {}), ...headers };
  const build = async () => ({ url, method: verb, body: textBody, headers: { ...base, ...(isApiOrigin ? await identities.headersFor(api, identity) : {}) } });
  let req = await build();
  let response = await once(req, fetchImpl);
  if (response.status === 401 && identity && api.identities?.kind === 'login') {
    identities.forget(api, identity);
    req = await build();
    response = await once(req, fetchImpl);
  }
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    api: api.name,
    method: verb,
    url,
    as: identity,
    // `own` is what the caller passed, without what the identity adds: a replay sends it again.
    request: { headers: maskHeaders(req.headers), own: maskHeaders(headers), body: textBody ?? null },
    response,
  };
}
