import { el, api, readerShell, ui } from './core.js';

// The session repository's git hooks and CI files, under its effects: shown, never run.
const HOOKS_STALE_MS = 60_000;
const HOOK_SOURCES = { git: 'Git', husky: 'Husky', lefthook: 'Lefthook', 'pre-commit': 'pre-commit', 'github-actions': 'GitHub Actions', 'gitlab-ci': 'GitLab CI' };
const repoHooksViews = new Map();
let isRepoHooksOpen = false;

async function openRepoHook(sessionId, file) {
  const body = readerShell({ glyph: '⚓', title: file.path, chips: [HOOK_SOURCES[file.source]] });
  const res = await api.repoHookFile(sessionId, file.path);
  if (!res.ok) { body.replaceChildren(el('p', { class: 'muted' }, 'Lecture impossible.')); return; }
  body.replaceChildren(el('div', { class: 'reader-doc' },
    res.data.isTruncated ? el('p', { class: 'muted' }, 'Fichier coupé à 100 Ko.') : '',
    el('pre', { class: 'fx-hook-text' }, res.data.text)));
}

function loadRepoHooks(sessionId, repaint) {
  const view = repoHooksViews.get(sessionId) ?? { at: 0, data: null, loading: false };
  repoHooksViews.set(sessionId, view);
  if (view.loading || Date.now() - view.at < HOOKS_STALE_MS) return view.data;
  view.loading = true;
  api.repoHooks(sessionId).then((res) => {
    const hasChanged = res.ok && JSON.stringify(res.data) !== JSON.stringify(view.data);
    Object.assign(view, { at: Date.now(), loading: false, data: res.ok ? res.data : view.data });
    if (hasChanged) repaint();
  }).catch(() => { view.loading = false; });
  return view.data;
}

export function repoHooksBlock(sessionId, repaint) {
  const data = loadRepoHooks(sessionId, repaint);
  if (!data?.files?.length) return '';
  return el('details', { class: 'fx-hooks', open: isRepoHooksOpen || null, ontoggle: (e) => { isRepoHooksOpen = e.currentTarget.open; } },
    el('summary', {}, el('span', {}, 'Hooks du dépôt'), ' ', el('span', { class: 'fx-nav-count' }, String(data.files.length))),
    el('p', { class: 'muted' }, 'Ce qui tourne autour de tes commits et de tes push. Claudar ne les lance jamais.'),
    ...ui.pager(data.files, { key: `hooks:${sessionId}`, render: (file) => el('button', { type: 'button', class: 'fx-hook', title: file.path, onclick: () => openRepoHook(sessionId, file) },
      el('code', {}, file.name), el('span', { class: 'muted' }, HOOK_SOURCES[file.source])) }));
}
