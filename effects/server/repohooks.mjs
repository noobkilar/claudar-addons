// What runs around a repository's commits and pushes: its git hooks and CI files, listed and read.
// Nothing here is ever executed.
import { execFile } from 'node:child_process';
import { closeSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAX_BYTES = 100 * 1024;
const MAX_FILES = 100;
const GIT_HOOKS = new Set(['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update', 'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc', 'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'post-index-change']);

const namesIn = (dir) => { try { return readdirSync(dir).sort(); } catch { return []; } };
const realOf = (path) => { try { return realpathSync(path); } catch { return null; } };
const isWithin = (path, dir) => path === dir || path.startsWith(`${dir}${sep}`);

// A regular file whose real place is in one of the allowed folders. Only a git hook may be a link.
function isReadable({ source, full }, allowed) {
  if (source !== 'git' && lstatSync(full).isSymbolicLink()) return false;
  const real = realOf(full);
  const dirs = source === 'git' ? allowed : allowed.slice(0, 1);
  return Boolean(real) && dirs.some((dir) => isWithin(real, dir)) && statSync(real).isFile();
}

async function placesOf(cwd) {
  if (!cwd) return null;
  try {
    const { stdout } = await run('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-path', 'hooks'], { timeout: 10_000 });
    const [repo, hooks] = stdout.split('\n');
    return { repo, hooks };
  } catch {
    return null;
  }
}

function candidatesOf({ repo, hooks }) {
  const of = (source, dir, keep) => namesIn(dir).filter(keep).map((name) => ({ source, name, full: join(dir, name) }));
  return [
    ...of('git', hooks, (n) => GIT_HOOKS.has(n)),
    ...of('husky', join(repo, '.husky'), (n) => !n.startsWith('.')),
    ...of('lefthook', repo, (n) => n === 'lefthook.yml'),
    ...of('pre-commit', repo, (n) => n === '.pre-commit-config.yaml'),
    ...of('github-actions', join(repo, '.github', 'workflows'), (n) => /\.ya?ml$/.test(n)),
    ...of('gitlab-ci', repo, (n) => n === '.gitlab-ci.yml'),
  ];
}

async function found(cwd) {
  const places = await placesOf(cwd);
  if (!places) return { repo: null, files: [] };
  const allowed = [places.repo, places.hooks].map(realOf).filter(Boolean);
  const shown = (full) => (isWithin(full, places.repo) ? relative(places.repo, full) : full);
  const seen = new Set();
  const files = candidatesOf(places)
    .filter((f) => isReadable(f, allowed) && !seen.has(f.full) && seen.add(f.full))
    .slice(0, MAX_FILES)
    .map((f) => ({ ...f, path: shown(f.full) }));
  return { repo: places.repo, files };
}

export async function repoHooks(cwd) {
  const { repo, files } = await found(cwd);
  return { repo, files: files.map(({ source, name, path }) => ({ source, name, path })) };
}

export async function repoHookFile(cwd, path) {
  const file = (await found(cwd)).files.find((f) => f.path === path);
  if (!file) return null;
  const buffer = Buffer.alloc(MAX_BYTES + 1);
  const fd = openSync(file.full, 'r');
  try {
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return { text: buffer.toString('utf8', 0, Math.min(read, MAX_BYTES)), isTruncated: read > MAX_BYTES };
  } finally {
    closeSync(fd);
  }
}
