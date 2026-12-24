import { join, relative, resolve } from 'node:path';

export const PROJECT_PATHS = ['CLAUDE.md', 'AGENTS.md', '.mcp.json', '.claude/CLAUDE.md', '.claude/settings.json', '.claude/rules', '.claude/skills', '.claude/agents', '.claude/hooks', '.claude/commands'];
export const PERSONAL_PATHS = ['CLAUDE.md', 'rules', 'skills', 'agents', 'hooks', 'commands'];
export const PERSONAL = 'personal';

const isInside = (folder, path) => { const way = relative(folder, path); return way === '' || (!way.startsWith('..') && !way.startsWith('/')); };

// What the team's command and git say, as one answer. `projects` maps a folder to what git read there.
export function statusOf({ rows, source, covers, projects, home, isStale }) {
  const covered = covers.map((path) => resolve(path.replace(/^~(?=\/|$)/, home)));
  const isCovered = (path) => covered.some((folder) => isInside(folder, path));
  const layers = {};
  const sessions = {};
  const updates = new Map();
  for (const [key, layer] of Object.entries(source?.layers ?? {})) layers[`source:${key}`] = { ...layer, kind: 'source', root: null, fetchedAt: null, catchUp: null };

  for (const row of rows) {
    const known = source?.sessions[row.sessionId];
    const session = { title: row.title ?? null, layers: (known?.layers ?? []).map((key) => `source:${key}`), staleLayers: (known?.staleLayers ?? []).map((key) => source.layers[key].label), canUpdate: Boolean(known?.update) };
    if (known?.update) updates.set(row.sessionId, known.update);
    const own = [];
    const project = projects.get(row.cwd);
    if (project && !isCovered(project.root)) {
      const { root, label, installed, latest, behind, fetchedAt, catchUp } = project;
      layers[`project:${root}`] = { kind: 'project', root, label, installed, latest, behind, fetchedAt, catchUp };
      own.push(`project:${root}`);
    }
    if (!isCovered(join(home, '.claude'))) {
      layers[PERSONAL] = { kind: PERSONAL, root: join(home, '.claude'), label: '~/.claude', installed: null, latest: null, behind: null, fetchedAt: null, catchUp: null };
      own.push(PERSONAL);
    }
    for (const key of own) {
      session.layers.push(key);
      if (isStale(key, row.startedAt)) session.staleLayers.push(layers[key].label);
    }
    sessions[row.sessionId] = session;
  }
  return { layers, sessions, updates };
}
