// Where a skill call or a rule comes from: a repo (a worktree named after it), the global layer, a plugin.
export function repoOf(path, profile = {}) {
  const p = String(path ?? '');
  const plugin = /\/\.claude\/plugins\/cache\/[^/]+\/([^/]+)\//.exec(p);
  if (plugin) return { key: `~plugin:${plugin[1]}`, label: `Plugin ${plugin[1]}` };
  if (/^(?:\/home\/[^/]+|\/Users\/[^/]+|~)\/\.claude(\/|$)/.test(p)) return { key: '~global', label: 'Global (~/.claude)' };
  const root = [...(profile.worktreeRoots ?? [])].sort((x, y) => y.length - x.length).find((r) => p.startsWith(`${r.replace(/\/+$/, '')}/`));
  const name = root ? p.slice(root.replace(/\/+$/, '').length + 1).split('/')[0] : null;
  if (!name) return { key: '~other', label: 'Ailleurs' };
  const worktree = new RegExp(`^(.+?)-(${profile.ticketSource ?? '(?:[A-Z][A-Z0-9]{1,9})-\\d+'})$`).exec(name);
  return worktree ? { key: worktree[1], label: `${worktree[1]} · ${worktree[2]}` } : { key: name, label: name };
}

// How a rule reaches the context: by default everywhere (~/.claude), by default in this repo
// (its CLAUDE.md and rules with no paths:), or only when a matching file is read (paths:).
export const RULE_SCOPES = {
  global: { key: 'global', label: 'Globale', hint: 'Chargée d’office dans chaque session, quel que soit le repo.' },
  repo: { key: 'repo', label: 'Repo', hint: 'Chargée d’office dans les sessions de ce repo.' },
  path: { key: 'path', label: 'Par chemin', hint: 'Chargée seulement quand la session lit un fichier qui correspond à ses paths:.' },
};
export const scopeOfType = (type) => (type === 'Nested' ? RULE_SCOPES.path : type === 'Project' || type === 'Local' ? RULE_SCOPES.repo : RULE_SCOPES.global);

export function ruleWhyText(why = {}) {
  if (why.kind === 'start') return 'au démarrage de la session';
  if (why.kind === 'resume') return 'remise à la reprise de la session';
  if (why.kind === 'compact') return 'remise après un compactage';
  if (why.kind === 'read') {
    if (why.file) return `en lisant ${String(why.file).split('/').pop()}${why.tool ? ` (${why.tool})` : ''}`;
    if (why.command) return `pendant ${why.tool ?? 'un outil'} : ${why.command}`;
    return `pendant ${why.tool ?? 'un outil'}`;
  }
  return 'cause inconnue';
}

// One entry per rule: every load in order, the first one (the one that put it in the context), and
// how many times it came back.
export function rulesSummaryOf(loads = []) {
  const byPath = new Map();
  for (const l of loads) {
    if (!byPath.has(l.path)) byPath.set(l.path, { path: l.path, type: l.type, scope: scopeOfType(l.type), loads: [] });
    byPath.get(l.path).loads.push(l);
  }
  return [...byPath.values()].map((r) => ({ ...r, first: r.loads[0], count: r.loads.length }));
}

const GROUP_ORDER = (key) => (key === '~global' ? 0 : key.startsWith('~plugin') ? 2 : key === '~other' ? 3 : 1);

export function grouped(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const g = keyOf(item);
    if (!groups.has(g.key)) groups.set(g.key, { ...g, items: [] });
    groups.get(g.key).items.push(item);
  }
  return [...groups.values()].sort((a, b) => GROUP_ORDER(a.key) - GROUP_ORDER(b.key) || a.label.localeCompare(b.label));
}

// "testing" from …/.claude/rules/testing.md; "CLAUDE.md" with the folder it sits in.
export function ruleName(path) {
  const parts = String(path).split('/');
  const file = parts.at(-1);
  const folder = parts.at(-2) ?? '';
  if (/^CLAUDE(\.local)?\.md$/.test(file)) return { name: file, where: folder === '.claude' ? '' : folder };
  return { name: file.replace(/\.md$/, ''), where: folder === 'rules' ? '' : folder };
}
