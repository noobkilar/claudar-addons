import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fetchProject, readProject } from '../git.mjs';

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const commit = (repo, file, text) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', text);
};

// A server repository with two builds of the layer, and a clone of it called `web`.
function scene() {
  const dir = mkdtempSync(join(tmpdir(), 'claude-layer-git-'));
  const server = join(dir, 'server');
  mkdirSync(server);
  git(server, 'init', '-qb', 'main');
  commit(server, 'CLAUDE.md', 'one');
  commit(server, 'src/app.js', 'code');
  commit(server, '.claude/rules/a.md', 'two');
  const web = join(dir, 'web');
  git(dir, 'clone', '-q', server, web);
  return { dir, server, web };
}

test('a current clone: its build counts the commits of the layer only', async () => {
  const { web } = scene();
  const project = await readProject(join(web, 'src'));
  assert.deepEqual([project.root, project.label, project.installed.build, project.latest, project.behind, project.catchUp], [web, 'web', '2', { build: '2' }, 0, null]);
  assert.ok(Date.parse(project.installed.at));
});

test('behind once the server moved and was fetched, and only by commits of the layer', async () => {
  const { server, web } = scene();
  commit(server, 'src/app.js', 'more code');
  commit(server, 'CLAUDE.md', 'three');
  assert.equal((await readProject(web)).behind, 0);
  assert.equal(await fetchProject(web), true);
  const project = await readProject(web);
  assert.deepEqual([project.installed.build, project.latest.build, project.behind, project.catchUp], ['2', '3', 1, 'git pull --ff-only']);
  assert.ok(Date.now() - Date.parse(project.fetchedAt) < 60_000);
});

test('on a branch the default branch is merged, and a worktree has its own lag under the same name', async () => {
  const { dir, server, web } = scene();
  git(web, 'worktree', 'add', '-q', '-b', 'feature', join(dir, 'web-feature'));
  commit(server, 'AGENTS.md', 'three');
  git(web, 'pull', '-q', '--ff-only');
  const [main, feature] = await Promise.all([readProject(web), readProject(join(dir, 'web-feature'))]);
  assert.deepEqual([main.behind, feature.behind, feature.catchUp, feature.label], [0, 1, 'git merge origin/main', 'web']);
  assert.notEqual(main.root, feature.root);
});

test('commits that differ over the same files are not a lag', async () => {
  const { server, web } = scene();
  commit(server, 'CLAUDE.md', 'three');
  commit(web, 'CLAUDE.md', 'three');
  await fetchProject(web);
  assert.equal((await readProject(web)).behind, 0);
});

test('no remote, or a shallow clone: a layer whose lag is not known', async () => {
  const { dir, server } = scene();
  const local = await readProject(server);
  assert.deepEqual([local.installed.build, local.latest, local.behind], ['2', null, null]);
  git(dir, 'clone', '-q', '--depth', '1', `file://${server}`, join(dir, 'shallow'));
  const shallow = await readProject(join(dir, 'shallow'));
  assert.deepEqual([shallow.installed, shallow.latest, shallow.behind], [null, null, null]);
});

test('no layer file, no repository or a folder that is gone: no project', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-layer-none-'));
  assert.equal(await readProject(dir), null);
  git(dir, 'init', '-qb', 'main');
  assert.equal(await readProject(dir), null);
  rmSync(dir, { recursive: true });
  assert.equal(await readProject(dir), null);
  assert.equal(await readProject(null), null);
});

test('a layer never committed yet has no build', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-layer-new-'));
  git(dir, 'init', '-qb', 'main');
  writeFileSync(join(dir, 'CLAUDE.md'), 'x');
  const project = await readProject(dir);
  assert.deepEqual([project.installed, project.latest, project.behind], [null, null, null]);
});
