// An API's OpenAPI document: search its endpoints and show one endpoint's sheet. A file is
// reloaded when it changes, a URL is fetched again after five minutes.
import { readFileSync, statSync } from 'node:fs';
import { expandHome } from './home.mjs';

const URL_TTL_MS = 5 * 60_000;
const MAX_FOUND = 30;
const MAX_DEPTH = 6;
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

function resolveRefs(value, doc, depth = 0, seen = new Set()) {
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, doc, depth, seen));
  if (!value || typeof value !== 'object') return value;
  if (typeof value.$ref === 'string' && value.$ref.startsWith('#/')) {
    if (depth >= MAX_DEPTH || seen.has(value.$ref)) return { $ref: value.$ref, isCut: true };
    const target = value.$ref.slice(2).split('/').reduce((o, k) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
    return resolveRefs(target ?? {}, doc, depth + 1, new Set([...seen, value.$ref]));
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveRefs(v, doc, depth, seen)]));
}

const templateRegex = (path) => new RegExp(`^${path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^/}]+\}/g, '[^/]+')}/?$`);

export function createOpenApi({ fetchImpl = (...a) => fetch(...a) } = {}) {
  const cache = new Map();

  async function load(api) {
    const source = api.openapi;
    if (!source) return { missing: true, hint: api.generate ?? null };
    const isUrl = /^https?:\/\//.test(source);
    const hit = cache.get(api.name);
    try {
      if (isUrl) {
        if (hit && hit.source === source && Date.now() - hit.at < URL_TTL_MS) return { doc: hit.doc };
        const res = await fetchImpl(source, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
        if (!res.ok) return { missing: true, hint: api.generate ?? null };
        const doc = await res.json();
        cache.set(api.name, { source, at: Date.now(), doc });
        return { doc };
      }
      const path = expandHome(source);
      const mtime = statSync(path).mtimeMs;
      if (hit && hit.source === source && hit.mtime === mtime) return { doc: hit.doc };
      const doc = JSON.parse(readFileSync(path, 'utf8'));
      cache.set(api.name, { source, mtime, doc });
      return { doc };
    } catch {
      return { missing: true, hint: api.generate ?? null };
    }
  }

  const operations = (doc) => Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    METHODS.filter((m) => item?.[m]).map((m) => ({ method: m.toUpperCase(), path, summary: item[m].summary ?? item[m].description?.split('\n')[0] ?? '', tag: item[m].tags?.[0] ?? null })));

  function templateOf(doc, api, method, target) {
    const pathname = /^https?:\/\//.test(target) ? new URL(target).pathname : String(target).split('?')[0];
    const basePath = api.base ? new URL(api.base).pathname.replace(/\/+$/, '') : '';
    const rel = `/${pathname.replace(/^\/+/, '')}`;
    const candidates = [...new Set([rel, basePath + rel, basePath && rel.startsWith(basePath) ? rel.slice(basePath.length) || '/' : rel])];
    const paths = Object.keys(doc.paths ?? {}).filter((p) => doc.paths[p]?.[method.toLowerCase()]);
    for (const c of candidates) if (paths.includes(c)) return c;
    for (const c of candidates) {
      const found = paths.find((p) => templateRegex(p).test(c));
      if (found) return found;
    }
    return null;
  }

  return {
    load,
    async find(api, words) {
      const { doc } = await load(api);
      if (!doc) return [];
      const terms = String(words ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      return operations(doc).filter((op) => {
        const hay = `${op.method} ${op.path} ${op.summary} ${op.tag ?? ''}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      }).slice(0, MAX_FOUND);
    },
    async sheet(api, method, target) {
      const { doc } = await load(api);
      if (!doc) return null;
      const path = templateOf(doc, api, method, target);
      if (!path) return null;
      const item = doc.paths[path];
      const op = item[method.toLowerCase()];
      return resolveRefs({
        method: method.toUpperCase(),
        path,
        summary: op.summary ?? '',
        description: op.description ?? '',
        parameters: [...(item.parameters ?? []), ...(op.parameters ?? [])],
        requestBody: op.requestBody ?? null,
        responses: op.responses ?? {},
      }, doc);
    },
  };
}

// The sheet as text for a session: what to send, what comes back.
export function sheetText(sheet) {
  const lines = [`${sheet.method} ${sheet.path}`, sheet.summary, ...(sheet.description && sheet.description !== sheet.summary ? [sheet.description] : [])];
  if (sheet.parameters.length) {
    lines.push('', 'Parameters:');
    for (const p of sheet.parameters) lines.push(`  ${p.name} (${p.in}${p.required ? ', required' : ''}) ${p.schema?.type ?? ''}${p.description ? `: ${p.description}` : ''}`);
  }
  const body = sheet.requestBody?.content?.['application/json']?.schema;
  if (body) lines.push('', 'Body (application/json):', JSON.stringify(body, null, 2));
  lines.push('', 'Responses:');
  for (const [code, r] of Object.entries(sheet.responses)) lines.push(`  ${code} ${r.description ?? ''}`);
  return lines.join('\n');
}
