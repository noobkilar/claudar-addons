export default function register(claudar) {
  const { el, skeleton } = claudar;
  const { button: uiButton, card: uiCard, chip: uiChip, empty: uiEmpty, pager: uiPager } = claudar.ui;
  // The Usage addon: ccusage's figures as cards, all sessions together, at API-equivalent prices.
  let usageCache = null;
  let usageLoadedAt = 0;
  const usd = (n, digits = 2) => (n == null ? '–' : `$${n.toFixed(digits)}`);
  
  let isUsagePending = false;

  function refreshUsage() {
    if (isUsagePending) return;
    isUsagePending = true;
    claudar.api.get('/ccusage').catch(() => ({ ok: false })).then((res) => {
      usageCache = res.ok ? res.data : { error: 'Claudar ne répond pas.' };
      usageLoadedAt = Date.now();
    }).finally(() => { isUsagePending = false; claudar.rerender(); });
  }
  
  // Worktrees and slots by ticket, with what Claude cost on each (sessions tied to a ticket by the
  // activity log). Refreshed with the rest of the addon, at most once a minute.
  let worktreesCache = null;
  let worktreesLoadedAt = 0;
  
  let isWorktreesPending = false;

  function refreshWorktrees(force = false) {
    if (isWorktreesPending) return;
    isWorktreesPending = true;
    claudar.api.get(force ? '/worktrees?force=1' : '/worktrees').catch(() => ({ ok: false })).then((res) => {
      worktreesCache = res.ok ? res.data : { error: 'Claudar ne répond pas.' };
      worktreesLoadedAt = Date.now();
    }).finally(() => { isWorktreesPending = false; claudar.rerender(); });
  }
  
  function worktreeRow(r) {
    const s = r.slot;
    const slotBadge = s ? el('span', { class: `wt-slot${s.containers.running ? ' is-up' : ''}`, title: Object.entries(s.ports).map(([k, v]) => `${k} :${v}`).join(', ') || null }, `slot ${s.index}`, el('span', { class: 'muted' }, ` · ${s.containers.running}/${s.containers.total} conteneurs`)) : '';
    const cost = r.cost.week > 0 ? el('span', { class: 'wt-cost num', title: 'Coût Claude, aux prix de l’API' }, r.cost.today > 0 ? `${usd(r.cost.today)} aujourd’hui · ` : '', el('b', {}, usd(r.cost.week, 0)), ' sur 7 j') : '';
    return el('li', { class: 'wt-row' },
      el('div', { class: 'wt-head' }, el('span', { class: 'wt-ticket', title: r.ticket }, r.ticket.replace(/^\/home\/[^/]+/, '~')), slotBadge, cost),
      r.worktrees.length ? el('div', { class: 'wt-repos' }, ...r.worktrees.map((w) => el('span', { class: `wt-repo${w.isPrunable ? ' is-gone' : ''}`, title: `${w.branch ?? 'détaché'}\n${w.path}${w.isPrunable ? '\nLe dossier n’existe plus : git worktree prune' : ''}` }, w.repo))) : el('div', { class: 'wt-repos muted' }, 'aucun worktree'));
  }
  
  function worktreesSection() {
    const node = el('section', { class: 'wt', 'aria-label': 'Worktrees et slots' });
    if (!worktreesCache || Date.now() - worktreesLoadedAt > 60_000) refreshWorktrees();
    if (!worktreesCache) return node.append(skeleton({ count: 3, label: 'Chargement des worktrees et des slots' })), node;
    if (worktreesCache.error) return node.append(el('p', { class: 'muted' }, worktreesCache.error)), node;
    const rows = worktreesCache.rows ?? [];
    const active = rows.filter((r) => r.slot || r.cost.week > 0);
    const quiet = rows.filter((r) => !(r.slot || r.cost.week > 0));
    const c = worktreesCache.ceiling;
    const count = rows.reduce((n, r) => n + r.worktrees.length, 0);
    node.append(
      el('div', { class: 'wt-top' },
        el('span', { class: 'wt-title' }, 'Worktrees et slots'),
        c ? uiChip(`slots ${c.used} sur ${c.ceiling}`, { tone: c.used >= c.ceiling ? 'danger' : 'accent', title: 'Slots pris sur le plafond calculé par slots status' }) : '',
        el('span', { class: 'muted' }, `${count} worktrees`),
        uiButton('Rafraîchir', { size: 'sm', onclick: (e) => { e.currentTarget.disabled = true; refreshWorktrees(true); } })),
      active.length ? el('ul', { class: 'wt-list' }, ...uiPager(active, { key: 'usage:active', render: worktreeRow })) : uiEmpty('Aucun slot pris ni coût Claude sur un worktree cette semaine.'),
      quiet.length ? el('details', { class: 'wt-quiet' }, el('summary', {}, `${quiet.length} sans activité cette semaine`), el('ul', { class: 'wt-list' }, ...uiPager(quiet, { key: 'usage:quiet', render: worktreeRow }))) : '',
      worktreesCache.hasCosts ? '' : el('p', { class: 'muted us-foot' }, 'Les coûts par ticket arrivent au prochain calcul de ccusage.'));
    return node;
  }
  
  function usageAddon() {
    const node = el('div', { class: 'addon-usage', 'data-addon': 'usage' });
    if (!usageCache || Date.now() - usageLoadedAt > 60_000) refreshUsage();
    if (!usageCache) return node.append(el('div', { class: 'us-cards' }, ...Array.from({ length: 3 }, () => skeleton({ kind: 'cards', count: 1, label: 'Chargement de l’usage' })))), node;
    if (usageCache.error && !usageCache.today) return node.append(el('p', { class: 'muted' }, usageCache.error)), node;
    const b = usageCache.block;
    const elapsed = b ? Math.min(1, (Date.now() - Date.parse(b.start)) / (Date.parse(b.end) - Date.parse(b.start))) : 0;
    const days = usageCache.days ?? [];
    const max = Math.max(1, ...days.map((d) => d.cost));
    node.append(
      el('div', { class: 'us-cards' },
        uiCard([el('span', { class: 'us-k' }, 'Aujourd’hui'), el('span', { class: 'us-v' }, usd(usageCache.today?.cost)), el('span', { class: 'us-s' }, `${Math.round((usageCache.today?.tokens ?? 0) / 1e6)} M tokens`)], { tag: 'div', class: 'us-card' }),
        uiCard([el('span', { class: 'us-k' }, '7 jours'), el('span', { class: 'us-v' }, usd(usageCache.week?.cost, 0))], { tag: 'div', class: 'us-card' }),
        uiCard([el('span', { class: 'us-k' }, 'Ce mois'), el('span', { class: 'us-v' }, usd(usageCache.month?.cost, 0))], { tag: 'div', class: 'us-card' })),
      b ? el('section', { class: 'us-block' },
        el('div', { class: 'us-line' }, el('span', {}, 'Bloc de 5 h'), el('span', { class: 'us-v small' }, usd(b.cost)), el('span', { class: 'muted' }, b.remainingMinutes != null ? `encore ${Math.floor(b.remainingMinutes / 60)} h ${String(b.remainingMinutes % 60).padStart(2, '0')}` : '')),
        el('div', { class: 'us-bar', role: 'img', 'aria-label': `${Math.round(elapsed * 100)} % du bloc écoulé` }, el('span', { style: `width:${Math.round(elapsed * 100)}%` })),
        el('div', { class: 'us-line muted' }, el('span', {}, b.costPerHour != null ? `${usd(b.costPerHour, 0)}/h` : ''), el('span', {}, b.projectedCost != null ? `projection ${usd(b.projectedCost, 0)}` : ''))) : el('p', { class: 'muted' }, 'Aucun bloc actif.'),
      days.length ? el('section', { class: 'us-days', 'aria-label': 'Coût par jour' }, ...days.map((d) => el('div', { class: 'us-day', title: `${d.date} : ${usd(d.cost)}` }, el('span', { class: 'us-col', style: `height:${Math.max(2, Math.round((d.cost / max) * 60))}px` }), el('span', { class: 'us-d' }, d.date.slice(8))))) : '',
      worktreesSection(),
      el('p', { class: 'muted us-foot' }, 'Chiffres de ccusage, toutes sessions, aux prix de l’API : ton forfait ne les facture pas, ils mesurent l’usage.', ' ', uiButton('Recalculer', { size: 'sm', onclick: async (e) => { const button = e.currentTarget; button.disabled = true; const res = await claudar.api.post('/ccusage/refresh', {}).catch(() => ({ ok: false })); if (!res.ok) { button.disabled = false; return claudar.toast('Le recalcul a échoué.'); } usageLoadedAt = 0; refreshUsage(); } })),
    );
    return node;
  }

  return { render: usageAddon };
}
