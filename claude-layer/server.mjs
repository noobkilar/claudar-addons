import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fetchProject, readProject } from './git.mjs';
import { createDigests } from './digests.mjs';
import { askSource } from './source.mjs';
import { PERSONAL, PERSONAL_PATHS, PROJECT_PATHS, statusOf } from './status.mjs';

const FRESH_MS = 20_000;
const MAX_SCRIPT_BYTES = 512 * 1024;
const IDLE = { state: 'idle', startedAt: null, endedAt: null, exitCode: null, lastError: null, lineCount: 0 };
const keyOf = ({ cwd, command }) => JSON.stringify([cwd, command]);

export function activate(claudar) {
  const home = homedir();
  const command = String(claudar.config?.source ?? '').trim();
  const digests = createDigests({ file: join(claudar.dataDir, 'digests.json') });
  const canRun = typeof claudar.createRun === 'function';
  let last = null;
  let pending = null;
  let covers = [];
  const runs = new Map();
  let current = null;

  async function measure({ isRefresh = false } = {}) {
    const rows = claudar.rows().filter((row) => row.sessionId);
    const asked = rows.map((row) => ({ id: row.sessionId, cwd: row.cwd ?? null, startedAt: row.startedAt ?? null }));
    const folders = [...new Set(rows.map((row) => row.cwd).filter(Boolean))];
    const readAll = async () => new Map(await Promise.all(folders.map(async (cwd) => [cwd, await readProject(cwd)])));
    const [reply, projects] = await Promise.all([
      command ? askSource({ command, sessions: asked, isRefresh }) : { answer: null },
      readAll().then(async (found) => {
        if (!isRefresh) return found;
        const roots = new Map([...found.values()].filter(Boolean).map((project) => [project.commonDir, project.root]));
        await Promise.all([...roots.values()].map(fetchProject));
        return readAll();
      }),
    ]);
    // A command that fails once must not hand its folders back to git for a minute.
    if (reply.answer) covers = reply.answer.covers;
    for (const project of projects.values()) if (project) digests.see(`project:${project.root}`, project.root, PROJECT_PATHS);
    digests.see(PERSONAL, join(home, '.claude'), PERSONAL_PATHS);
    const status = statusOf({ rows, source: reply.answer, covers, projects, home, isStale: digests.isStale });
    return { ...status, at: Date.now(), sources: command ? [{ key: 'source', error: reply.error ?? null }] : [], notices: reply.answer?.notices ?? [] };
  }

  // One measure at a time, shared by every page and by Claudar's own question about old sessions.
  async function read(options = {}) {
    if (options.isRefresh || options.isForced) { await pending; last = null; }
    if (last && Date.now() - last.at < FRESH_MS) return last;
    pending ??= measure(options).then((status) => { last = status; return status; }).finally(() => { pending = null; });
    return pending;
  }

  const runOf = (update) => (update && runs.get(keyOf(update))) || null;
  const isRunning = () => current?.state().state === 'running';

  function answerOf({ sources, layers, sessions, updates, notices }) {
    const withRun = Object.fromEntries(Object.entries(sessions).map(([id, session]) => {
      const run = runOf(updates.get(id));
      return [id, { ...session, canUpdate: session.canUpdate && canRun, isRunOwn: Boolean(run) && run === current }];
    }));
    return { sources, layers, sessions: withRun, notices, run: current?.state() ?? IDLE, canRun };
  }

  async function onRunChange() {
    if (!isRunning()) await read({ isForced: true });
    claudar.broadcast('status', {});
  }

  async function updateOf(sessionId) {
    const { updates } = await read();
    return updates.get(sessionId) ?? null;
  }

  function scriptOf({ cwd, script }) {
    if (!script) return { path: null, text: null };
    const path = resolve(cwd, script);
    try { return { path, text: statSync(path).size > MAX_SCRIPT_BYTES ? null : readFileSync(path, 'utf8') }; } catch { return { path, text: null }; }
  }

  return {
    routes: {
      'GET /status': async () => ({ json: answerOf(await read()) }),
      'POST /check': async () => ({ json: answerOf(await read({ isRefresh: true })) }),
      'POST /run': async ({ body }) => {
        if (!canRun) return { status: 409, json: { code: 'too_old' } };
        const update = await updateOf(body?.sessionId);
        if (!update) return { status: 409, json: { code: 'no_update' } };
        if (!isRunning()) {
          const key = keyOf(update);
          if (!runs.has(key)) runs.set(key, claudar.createRun({ command: update.command, cwd: update.cwd, onChange: onRunChange }));
          current = runs.get(key);
          current.start();
        }
        return { status: 202, json: { run: current.state() } };
      },
      'GET /log': async ({ url }) => ({ json: current?.log(Number(url.searchParams.get('after')) || 0) ?? { lines: [], next: 0 } }),
      'GET /script': async ({ url }) => {
        const update = await updateOf(url.searchParams.get('sessionId'));
        if (!update) return { status: 409, json: { code: 'no_update' } };
        return { json: { command: update.command, cwd: update.cwd, ...scriptOf(update) } };
      },
    },
    hooks: {
      outdatedSessions: async () => {
        const { sessions } = await read();
        return Object.fromEntries(Object.entries(sessions).filter(([, session]) => session.staleLayers.length).map(([id, session]) => [id, session.staleLayers.join(', ')]));
      },
    },
  };
}
