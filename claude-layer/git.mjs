import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const LAYER_PATHS = ['CLAUDE.md', 'AGENTS.md', '.mcp.json', '.claude'];
const REMOTE = 'origin';
const READ_TIMEOUT_MS = 10_000;
const FETCH_TIMEOUT_MS = 60_000;

// The output of a git command, or null when it fails, whatever the reason.
function git(cwd, args, timeout = READ_TIMEOUT_MS) {
  return new Promise((done) => {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
    execFile('git', args, { cwd, env, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => done(err ? null : stdout.trim()));
  });
}

const mtimeOf = (path) => { try { return statSync(path).mtimeMs; } catch { return 0; } };

async function defaultBranchOf(root) {
  const head = await git(root, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${REMOTE}/HEAD`]);
  for (const ref of [head, `${REMOTE}/main`, `${REMOTE}/master`]) {
    if (ref && await git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/${ref}^{commit}`])) return ref;
  }
  return null;
}

// Every worktree of a repository carries the repository's name.
const labelOf = (commonDir) => (basename(commonDir) === '.git' ? basename(dirname(commonDir)) : basename(commonDir).replace(/\.git$/, ''));

// The Claude layer of the repository holding `cwd`: how many commits built it here and on the default
// branch, and how many are missing here. null: no repository, or none of the layer's files in it.
export async function readProject(cwd) {
  if (!cwd || !existsSync(cwd)) return null;
  const about = await git(cwd, ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir', '--is-shallow-repository']);
  const [root, gitDir, commonDir, isShallow] = about?.split('\n') ?? [];
  if (!isShallow || !LAYER_PATHS.some((path) => existsSync(join(root, path)))) return null;

  const common = resolve(cwd, commonDir);
  const project = { root, commonDir: common, label: labelOf(common), installed: null, latest: null, behind: null, fetchedAt: null, catchUp: null };
  const fetched = Math.max(mtimeOf(join(common, 'FETCH_HEAD')), mtimeOf(join(resolve(cwd, gitDir), 'FETCH_HEAD')));
  if (fetched) project.fetchedAt = new Date(fetched).toISOString();
  if (isShallow === 'true') return project;

  const count = async (range) => { const n = await git(root, ['rev-list', '--count', range, '--', ...LAYER_PATHS]); return n === null ? null : Number(n); };
  const [installed, at, upstream, branch] = await Promise.all([
    count('HEAD'),
    git(root, ['log', '-1', '--format=%cI', 'HEAD', '--', ...LAYER_PATHS]),
    defaultBranchOf(root),
    git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
  ]);
  if (installed) project.installed = { build: String(installed), at: at || null };
  if (!upstream) return project;

  const [latest, missing, isSame] = await Promise.all([
    count(upstream),
    count(`HEAD..${upstream}`),
    git(root, ['diff', '--quiet', 'HEAD', upstream, '--', ...LAYER_PATHS]).then((out) => out !== null),
  ]);
  if (latest) project.latest = { build: String(latest) };
  // The same files on both sides: a squashed merge leaves other commits, not another layer.
  project.behind = missing === null ? null : isSame ? 0 : missing;
  if (project.behind) project.catchUp = branch === upstream.slice(REMOTE.length + 1) ? 'git pull --ff-only' : `git merge ${upstream}`;
  return project;
}

export const fetchProject = async (root) => await git(root, ['fetch', '--quiet', REMOTE], FETCH_TIMEOUT_MS) !== null;
