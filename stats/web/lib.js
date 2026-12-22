const CONTEXT_LABELS = {
  'System prompt': 'Prompt système', 'System tools': 'Outils système', 'MCP tools': 'Outils MCP',
  'MCP server instructions': 'Instructions des serveurs MCP', 'Custom agents': 'Agents personnalisés',
  'Memory files': 'Fichiers mémoire', Skills: 'Skills', Messages: 'Messages', 'Free space': 'Espace libre',
  'Autocompact buffer': 'Réserve d’autocompact', 'MCP tools (deferred)': 'Outils MCP', 'System tools (deferred)': 'Outils système',
};
const countOf = (t) => (t ? t.rows.length + (t.rest?.count ?? 0) : null);

// The last /context of a session, brought to now: what was added since lands in Messages.
export function contextBreakdownOf(report, contextNow = 0) {
  if (!report?.categories?.length) return null;
  const byName = new Map(report.categories.map((c) => [c.name, c]));
  const grown = report.contextThen > 0 && contextNow > 0 ? contextNow - report.contextThen : 0;
  const isAdjusted = grown !== 0 && byName.has('Messages');
  const window = report.window;
  const live = report.categories.filter((c) => !c.isDeferred && c.name !== 'Free space' && c.name !== 'Autocompact buffer')
    .map((c) => ({ key: c.name, label: CONTEXT_LABELS[c.name] ?? c.name, tokens: c.name === 'Messages' ? Math.max(0, c.tokens + grown) : c.tokens }))
    .sort((a, b) => (a.key === 'Messages' ? -1 : b.key === 'Messages' ? 1 : b.tokens - a.tokens));
  const used = live.reduce((n, c) => n + c.tokens, 0);
  const buffer = byName.get('Autocompact buffer')?.tokens ?? 0;
  const free = Math.max(0, window - used - buffer);
  const pct = (n) => Math.round((n / window) * 1000) / 10;
  return {
    used, window, percent: Math.round((used / window) * 100), isAdjusted, model: report.model, at: report.at ?? null,
    rows: [...live, { key: 'Autocompact buffer', label: CONTEXT_LABELS['Autocompact buffer'], tokens: buffer }, { key: 'Free space', label: CONTEXT_LABELS['Free space'], tokens: free }].map((r) => ({ ...r, percent: pct(r.tokens) })),
    deferred: report.categories.filter((c) => c.isDeferred).map((c) => ({ key: c.name, label: CONTEXT_LABELS[c.name] ?? c.name, tokens: c.tokens })),
    counts: { memoryFiles: countOf(report.tables?.['Memory Files']), skills: countOf(report.tables?.Skills), agents: countOf(report.tables?.['Custom Agents']), mcpServers: countOf(report.tables?.['Other MCP tools, by server']) },
    tables: report.tables ?? {},
  };
}


export const shareOf = (w) => (w ? Math.min(100, w.percent) : null);
export const percentText = (p) => (p == null ? '—' : `${p < 1 ? p.toFixed(1).replace('.', ',') : Math.round(p)} %`);

// What a compaction would free, the same estimate as the server's: the context now, less the floor the
// last compaction left, or less the session's base plus a summary. Never below zero; null when unknown.
const SUMMARY_TOKENS = 15_000;
export function compactGainOf({ contextTokens, baseContext, floorAfterCompact = null }) {
  if (contextTokens == null || baseContext == null) return null;
  return Math.max(0, contextTokens - (floorAfterCompact ?? baseContext + SUMMARY_TOKENS));
}
