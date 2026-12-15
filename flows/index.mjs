import { DatabaseSync } from 'node:sqlite';
import { existsSync, readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';

// A run lasts from one skill use to the next one in the same session, or until 30 minutes pass
// with nothing written.
const RUN_GAP_MS = 30 * 60 * 1000;
const SCAN_WINDOW_MS = 90 * 24 * 3600 * 1000;
const DENIED_BY_USER = /^The user doesn't want to proceed/;

function readFrom(path, offset) {
  const fd = openSync(path, 'r');
  try {
    const chunks = [];
    const buf = Buffer.alloc(1 << 20);
    let position = offset;
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, position);
      if (n <= 0) break;
      chunks.push(Buffer.from(buf.subarray(0, n)));
      position += n;
    }
    const all = Buffer.concat(chunks);
    const end = all.lastIndexOf(0x0a);
    if (end < 0) return { lines: [], nextOffset: offset };
    const lines = all.subarray(0, end).toString('utf8').split('\n').flatMap((raw) => {
      try {
        return raw.trim() ? [JSON.parse(raw)] : [];
      } catch {
        return [];
      }
    });
    return { lines, nextOffset: offset + end + 1 };
  } finally {
    closeSync(fd);
  }
}

const freshState = () => ({ run: null, hasHumanPrompt: false, isInPing: false, lastMessageId: null });

const resultText = (c) => (typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x) => x?.text ?? '').join('') : '');

// `deps` are Claudar's own transcript helpers: { isPingLine, entriesOf, skillUsesOf, weightedTokens }.
export function openFlowsIndex(dbPath, deps) {
  const { isPingLine, entriesOf, skillUsesOf, weightedTokens } = deps;
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, offset INTEGER NOT NULL, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, skill TEXT NOT NULL, session_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL,
      weighted REAL NOT NULL, errors INTEGER NOT NULL, corrections INTEGER NOT NULL, nudges INTEGER NOT NULL, unattended INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_skill_time ON runs(skill, started_at);
  `);
  const getFile = db.prepare('SELECT offset, state FROM files WHERE path = ?');
  const putFile = db.prepare('INSERT OR REPLACE INTO files (path, offset, state) VALUES (?, ?, ?)');
  const putRun = db.prepare('INSERT OR REPLACE INTO runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');

  function saveRun(path, sessionId, run, state) {
    putRun.run(`${path}#${run.startedAt}`, run.skill, sessionId, run.startedAt, run.endedAt, run.weighted, run.errors, run.corrections, run.nudges, state.hasHumanPrompt ? 0 : 1);
  }

  function ingest(path, sessionId, state, line) {
    if (line.isSidechain) return;
    const at = Date.parse(line.timestamp);
    if (Number.isNaN(at)) return;
    if (state.run && at - state.run.endedAt > RUN_GAP_MS) {
      saveRun(path, sessionId, state.run, state);
      state.run = null;
    }
    if (isPingLine(line)) {
      state.isInPing = true;
      return;
    }
    const isToolResult = Array.isArray(line.message?.content) && line.message.content.some((c) => c?.type === 'tool_result');
    if (state.isInPing) {
      if (line.type === 'user' && !line.isMeta && !isToolResult) state.isInPing = false;
      else return;
    }
    const entries = entriesOf(line);
    const uses = skillUsesOf(line);
    if (uses.length && state.run) saveRun(path, sessionId, state.run, state);
    if (entries.some((e) => e.kind === 'command' || (e.kind === 'prompt' && !e.isPasted))) state.hasHumanPrompt = true;
    for (const use of uses) state.run = { skill: use.name, startedAt: at, endedAt: at, weighted: 0, errors: 0, corrections: 0, nudges: 0 };
    const run = state.run;
    if (!run) return;
    run.endedAt = at;
    const usage = line.type === 'assistant' ? line.message?.usage : null;
    if (usage && line.message.id !== state.lastMessageId) {
      state.lastMessageId = line.message.id;
      run.weighted += weightedTokens({ input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0 });
    }
    const results = Array.isArray(line.message?.content) ? line.message.content.filter((c) => c?.type === 'tool_result') : [];
    for (const r of results) {
      if (DENIED_BY_USER.test(resultText(r))) run.corrections += 1;
      else if (r.is_error === true) run.errors += 1;
    }
    for (const e of entries) {
      if (e.kind === 'interrupt') run.corrections += 1;
      else if (e.kind === 'prompt' && line.type === 'attachment') run.corrections += 1;
      else if (e.kind === 'prompt' && !e.isPasted) run.nudges += 1;
    }
  }

  function scanFile(path) {
    const sessionId = path.split('/').pop().replace(/\.jsonl$/, '');
    const row = getFile.get(path);
    const offset = row?.offset ?? 0;
    const size = statSync(path).size;
    if (size === offset) return false;
    const start = size < offset ? 0 : offset;
    const state = start === 0 ? freshState() : JSON.parse(row.state);
    const { lines, nextOffset } = readFrom(path, start);
    if (nextOffset === start) return false;
    db.exec('BEGIN');
    try {
      for (const line of lines) ingest(path, sessionId, state, line);
      if (state.run) saveRun(path, sessionId, state.run, state);
      putFile.run(path, nextOffset, JSON.stringify(state));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return true;
  }

  function scan(root, { now = Date.now() } = {}) {
    let files = 0;
    if (!existsSync(root)) return { files, runs: 0 };
    for (const dir of readdirSync(root)) {
      const full = join(root, dir);
      let names;
      try {
        names = readdirSync(full).filter((n) => n.endsWith('.jsonl'));
      } catch {
        continue;
      }
      for (const name of names) {
        const path = join(full, name);
        try {
          if (now - statSync(path).mtimeMs > SCAN_WINDOW_MS) continue;
          if (scanFile(path)) files += 1;
        } catch {}
      }
    }
    return { files, runs: db.prepare('SELECT COUNT(*) AS n FROM runs').get().n };
  }

  const median = (values) => {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const toMs = (v) => (Number.isFinite(v) ? v : v === Infinity ? Number.MAX_SAFE_INTEGER : 0);

  function runs({ skill, from = 0, to = Infinity }) {
    return db
      .prepare('SELECT * FROM runs WHERE skill = ? AND started_at BETWEEN ? AND ? ORDER BY started_at DESC LIMIT 500')
      .all(skill, toMs(from), toMs(to))
      .map((r) => ({ sessionId: r.session_id, startedAt: r.started_at, endedAt: r.ended_at, weighted: r.weighted, errors: r.errors, corrections: r.corrections, nudges: r.nudges, unattended: r.unattended === 1 }));
  }

  function summary({ from = 0, to = Infinity }) {
    const all = db.prepare('SELECT * FROM runs WHERE started_at BETWEEN ? AND ?').all(toMs(from), toMs(to));
    const groups = new Map();
    for (const r of all) {
      const key = `${r.skill}\u0000${r.unattended}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    return [...groups.values()]
      .map((g) => ({
        skill: g[0].skill,
        unattended: g[0].unattended === 1,
        runs: g.length,
        medianMs: median(g.map((r) => r.ended_at - r.started_at)),
        medianWeighted: median(g.map((r) => r.weighted)),
        totalWeighted: g.reduce((n, r) => n + r.weighted, 0),
        errorRate: g.filter((r) => r.errors > 0).length / g.length,
        correctionRate: g.filter((r) => r.corrections > 0).length / g.length,
        nudgesPerRun: g.reduce((n, r) => n + r.nudges, 0) / g.length,
      }))
      .sort((a, b) => b.totalWeighted - a.totalWeighted);
  }

  return { scan, summary, runs, close: () => db.close() };
}
