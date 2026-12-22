import { createPages } from './pages.mjs';

// The pages a session shows the developer, and the history kept per session.
export function activate(claudar) {
  const { profile, expandHome, framingOf, isLocalPage } = claudar.core;
  const pages = createPages({
    stateDir: claudar.dataDir,
    broadcast: claudar.broadcast,
    browserOf: () => profile().browser,
    slotsDirOf: () => expandHome(profile().slots?.dir ?? null),
    framingOf,
    isLocalPage,
  });
  return {
    routes: {
      'POST /open': async ({ body }) => {
        try {
          return { json: await pages.open({ sessionId: body.sessionId, target: String(body.target ?? '').slice(0, 4000), title: typeof body.title === 'string' ? body.title.slice(0, 200) : null, note: typeof body.note === 'string' ? body.note.slice(0, 1000) : null, cwd: typeof body.cwd === 'string' ? body.cwd : null }) };
        } catch (err) {
          return { status: 400, json: { error: err.code ?? 'refused', why: err.message } };
        }
      },
      'GET /pages': async ({ url }) => ({ json: { pages: pages.list(url.searchParams.get('sessionId')) } }),
    },
  };
}
