import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const HISTORY = 20;
const MAX_FILES = 5_000;
const MAX_READ_BYTES = 1024 * 1024;
const SKIPPED = new Set(['node_modules', '__pycache__', 'worktrees']);

// The files under `paths`, links followed, a folder never read twice.
function filesOf(root, paths) {
  const files = [];
  const seen = new Set();
  let newest = 0;
  const visit = (relative) => {
    if (files.length >= MAX_FILES) return;
    const path = join(root, relative);
    let stat;
    try { stat = statSync(path); } catch { return; }
    if (stat.isFile()) {
      newest = Math.max(newest, stat.mtimeMs);
      files.push({ relative, path, size: stat.size, mtimeMs: stat.mtimeMs });
    } else if (stat.isDirectory()) {
      const real = realpathSync(path);
      if (seen.has(real)) return;
      seen.add(real);
      newest = Math.max(newest, stat.mtimeMs);
      let names;
      try { names = readdirSync(path).sort(); } catch { return; }
      for (const name of names) if (!name.startsWith('.') && !SKIPPED.has(name)) visit(join(relative, name));
    }
  };
  for (const path of paths) visit(path);
  return { files, newest };
}

// What each layer's files contained over time, so that a session is told apart from the files of today.
export function createDigests({ file, now = Date.now }) {
  let history = {};
  try { history = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch { history = {}; }
  const hashes = new Map();

  function hashOf({ path, size, mtimeMs }) {
    if (size > MAX_READ_BYTES) return `size:${size}`;
    const known = hashes.get(path);
    if (known?.size === size && known.mtimeMs === mtimeMs) return known.hash;
    let hash = 'unreadable';
    try { hash = createHash('sha1').update(readFileSync(path)).digest('hex'); } catch { return hash; }
    hashes.set(path, { size, mtimeMs, hash });
    return hash;
  }

  function save() {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(history));
    renameSync(`${file}.tmp`, file);
  }

  return {
    see(key, root, paths) {
      const { files, newest } = filesOf(root, paths);
      const digest = createHash('sha1').update(files.map((f) => `${f.relative}\0${hashOf(f)}`).join('\n')).digest('hex');
      const entries = history[key] ??= [];
      const last = entries.at(-1);
      if (last?.digest === digest) return;
      const at = now();
      // The files say when they changed, which may be a while before anyone looked.
      const changedAt = newest > (last?.at ?? 0) && newest <= at ? newest : at;
      entries.push(last ? { at: changedAt, digest } : { at, changedAt, digest });
      history[key] = entries.slice(-HISTORY);
      save();
    },
    isStale(key, startedAt) {
      const entries = history[key];
      const started = Date.parse(startedAt ?? '');
      if (!entries?.length || Number.isNaN(started)) return false;
      const loaded = entries.findLast((e) => e.at <= started);
      if (loaded) return loaded.digest !== entries.at(-1).digest;
      const [first] = entries;
      return (first.changedAt ?? first.at) > started || first.digest !== entries.at(-1).digest;
    },
  };
}
