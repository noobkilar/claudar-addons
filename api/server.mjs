import { createIdentities, sendCall } from './client.mjs';
import { createApiCalls } from './calls.mjs';
import { createOpenApi, sheetText } from './openapi.mjs';

// An API by name or the default one; null when none is asked for and none is declared.
const declaredApiOf = (apiOf) => (name) => {
  try { return apiOf(name || undefined); } catch (err) {
    if (name || err.code !== 'no_api') throw err;
    return null;
  }
};

const isFromPage = (req) => req.headers['sec-fetch-mode'] === 'cors';

// The developer's click: a session's curl or node sends no Sec-Fetch-Mode.
const pageOnly = (handler) => async (request) => (isFromPage(request.req) ? handler(request) : { status: 403, json: { code: 'page_only' } });

// The API client: calls, approvals and the OpenAPI sheets.
export function activate(claudar) {
  const { apiOf, profile } = claudar.core;
  const declaredApi = declaredApiOf(apiOf);
  const identities = createIdentities();
  const openApi = createOpenApi();
  const apiCalls = createApiCalls({ stateDir: claudar.dataDir, broadcast: claudar.broadcast, apiOf: (name) => apiOf(name), send: (req) => sendCall(req, { identities }) });
  return { routes: {
    // The API client (bin/claudar-api and the API addon). A call from the page is the developer's own:
    // the browser marks it with Sec-Fetch-Mode, which a session's curl or node does not send.
    'GET /list': async () => ({ json: { default: profile().apis?.default ?? null, names: Object.keys(profile().apis?.list ?? {}) } }),
    'GET /identities': async ({ url }) => {
      try {
        const api = declaredApi(url.searchParams.get('api'));
        if (!api) return { json: { api: null, names: [] } };
        return { json: { api: api.name, names: await identities.names(api) } };
      } catch (err) { return { status: 400, json: { code: err.code ?? 'bad', message: err.message } }; }
    },
    'GET /calls': async ({ url }) => ({ json: { calls: apiCalls.list(url.searchParams.get('sessionId')) } }),
    'GET /pending': async () => ({ json: apiCalls.pending() }),
    'POST /send': async ({ req, body }) => {
      const isPage = body.by === 'developer' && isFromPage(req);
      const input = {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 64) : null,
        api: typeof body.api === 'string' ? body.api : undefined,
        method: String(body.method ?? 'GET').slice(0, 10),
        target: String(body.target ?? '').slice(0, 4000),
        body: body.body ?? null,
        headers: body.headers && typeof body.headers === 'object' ? body.headers : {},
        as: typeof body.as === 'string' ? body.as : null,
      };
      if (!input.target) return { status: 400, json: { status: 'refused', why: 'no path or URL' } };
      try {
        return { json: await apiCalls.send(input, { by: isPage ? 'developer' : 'session' }) };
      } catch (err) {
        return { status: 400, json: { status: 'refused', code: err.code ?? null, why: err.message } };
      }
    },
    'GET /find': async ({ url }) => {
      try {
        const api = declaredApi(url.searchParams.get('api'));
        if (!api) return { json: { api: null, missing: true, hint: null, found: [] } };
        const loaded = await openApi.load(api);
        return { json: { api: api.name, missing: Boolean(loaded.missing), hint: loaded.hint ?? null, found: loaded.missing ? [] : await openApi.find(api, url.searchParams.get('q') ?? '') } };
      } catch (err) { return { status: 400, json: { code: err.code ?? 'bad', message: err.message } }; }
    },
    'GET /doc': async ({ url }) => {
      try {
        const api = declaredApi(url.searchParams.get('api'));
        if (!api) return { json: { api: null, missing: true, hint: null, sheet: null, text: null } };
        const loaded = await openApi.load(api);
        if (loaded.missing) return { json: { api: api.name, missing: true, hint: loaded.hint ?? null, sheet: null, text: null } };
        const sheet = await openApi.sheet(api, String(url.searchParams.get('method') ?? 'GET'), String(url.searchParams.get('path') ?? ''));
        return { json: { api: api.name, missing: false, sheet, text: sheet ? sheetText(sheet) : null } };
      } catch (err) { return { status: 400, json: { code: err.code ?? 'bad', message: err.message } }; }
    },
    'POST /approve': pageOnly(async ({ body }) => ({ json: { isDone: apiCalls.approve(String(body.id ?? '')) } })),
    'POST /cancel': pageOnly(async ({ body }) => ({ json: { isDone: apiCalls.cancel(String(body.id ?? '')) } })),
  } };
}
