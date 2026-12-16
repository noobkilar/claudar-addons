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

// Every skill the session called, and every one its subagents called, grouped by name, the most called first.
export function skillsOf(view) {
  const calls = [
    ...(view?.skills ?? []).map((k) => ({ ...k, by: null })),
    ...(view?.subagents ?? []).flatMap((a) => (a.skills ?? []).map((k) => ({ ...k, by: a.description }))),
  ];
  const byName = new Map();
  for (const c of calls) {
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name).push(c);
  }
  return [...byName].sort((a, b) => b[1].length - a[1].length);
}
