// The pages a session opens for the developer to look at (claudar-open), kept per session, each checked for
// whether it lets Claudar show it in a frame (framingOf and isLocalPage come from Claudar's core).
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

const KEPT = 50;
const SESSION_ID = /^[0-9a-f-]{36}$/;
const CHECK_TIMEOUT_MS = 3_000;

// The slot a working directory belongs to, from the slot manifests (`<dir>/<ticket>/slot.json`).
export function slotOfCwd(cwd, slotsDir) {
  if (!cwd || !slotsDir || !existsSync(slotsDir)) return null;
  for (const name of readdirSync(slotsDir)) {
    try {
      const slot = JSON.parse(readFileSync(join(slotsDir, name, 'slot.json'), 'utf8'));
      const trees = Object.values(slot.worktrees ?? {});
      if (trees.some((tree) => cwd === tree || cwd.startsWith(tree.endsWith(sep) ? tree : tree + sep))) return slot;
    } catch {}
  }
  return null;
}

export function resolvePage(target, { cwd, browser, slotOf = () => null }) {
  const text = String(target ?? '').trim();
  if (/^https?:\/\//i.test(text)) return new URL(text).href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !text.startsWith('story:')) throw Object.assign(new Error('only http(s) pages, paths and story:<id> open in Claudar'), { code: 'bad_target' });
  if (text.startsWith('story:')) {
    if (!browser?.storybook) throw Object.assign(new Error('no browser.storybook in the profile: give the full Storybook URL'), { code: 'no_storybook' });
    return `${browser.storybook.replace(/\/$/, '')}/?path=/story/${text.slice('story:'.length)}`;
  }
  const spaPort = slotOf(cwd)?.ports?.spa;
  const base = spaPort ? `http://localhost:${spaPort}` : browser?.base;
  if (!base) throw Object.assign(new Error('no browser.base in the profile: give a full URL'), { code: 'no_base' });
  return new URL(text.startsWith('/') ? text : `/${text}`, base).href;
}

export function createPages({ stateDir, broadcast, fetchImpl = fetch, browserOf, slotsDirOf = () => null, framingOf, isLocalPage }) {
  const dir = join(stateDir, 'pages');
  const fileOf = (sessionId) => join(dir, `${sessionId}.jsonl`);

  async function isFramable(url) {
    if (!isLocalPage(url)) return false;
    try {
      const res = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
      res.body?.cancel?.();
      return framingOf(res.headers);
    } catch {
      // Not reachable from here: the frame shows the browser's own error, and « Ouvrir dans Chrome » stays.
      return true;
    }
  }

  async function open({ sessionId, target, title, note, cwd }) {
    if (!SESSION_ID.test(String(sessionId ?? ''))) throw Object.assign(new Error('a page opens for a session'), { code: 'no_session' });
    const url = resolvePage(target, { cwd, browser: browserOf(), slotOf: (c) => slotOfCwd(c, slotsDirOf()) });
    const page = { id: randomUUID(), at: new Date().toISOString(), url, title: title?.trim() || null, note: note?.trim() || null, isFramable: await isFramable(url) };
    mkdirSync(dir, { recursive: true });
    const file = fileOf(sessionId);
    appendFileSync(file, `${JSON.stringify(page)}\n`);
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    if (lines.length > KEPT) writeFileSync(file, `${lines.slice(-KEPT).join('\n')}\n`);
    broadcast('pages', { sessionId, page });
    return { page };
  }

  function list(sessionId) {
    if (!SESSION_ID.test(String(sessionId ?? '')) || !existsSync(fileOf(sessionId))) return [];
    return readFileSync(fileOf(sessionId), 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }).reverse();
  }

  return { open, list };
}
