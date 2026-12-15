import { storiesOf } from './stories.mjs';

const DEFAULT_URL = 'http://localhost:6006';
const TIMEOUT_MS = 2_000;

// Claudar's page frames this machine only.
const isLocal = (url) => { try { return ['localhost', '127.0.0.1'].includes(new URL(url).hostname); } catch { return false; } };

async function indexOf(url) {
  if (!isLocal(url)) return null;
  try {
    const res = await fetch(`${url}/index.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const { entries } = res.ok ? await res.json() : {};
    return entries ? Object.values(entries) : null;
  } catch {
    return null;
  }
}

export function activate(claudar) {
  return {
    routes: {
      'GET /list': async ({ url }) => {
        const sessionId = url.searchParams.get('sessionId') ?? '';
        const address = String(claudar.config?.url || DEFAULT_URL).replace(/\/+$/, '');
        const entries = await indexOf(address);
        const session = entries && claudar.session(sessionId);
        const stories = session ? storiesOf({ entries, lines: claudar.transcriptLines(sessionId), cwd: session.cwd }) : [];
        return { json: { url: address, isUp: Boolean(entries), stories } };
      },
    },
  };
}
