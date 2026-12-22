const DAY_MS = 86_400_000;
const durationText = (ms) => {
  const s = Math.round((Number(ms) || 0) / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};

export default function register(claudar) {
  const { formatTokens } = claudar;
  let flowsRange = 7;
  let flowsCache = null;
  let sessionRows = null;
  const shell = (...body) => claudar.el('section', { class: 'addon addon-flows', 'data-addon': 'flows' }, ...body);
  const ask = (request) => request.catch(() => ({ ok: false }));
  async function loadFlows() {
    const to = Date.now();
    const res = await ask(claudar.api.get(`/summary?from=${to - flowsRange * DAY_MS}&to=${to}`));
    flowsCache = res.ok ? res.data : { hasFailed: true };
    claudar.rerender();
  }

  const FLOW_SIGNALS = [
    ['errors', 'erreur', 'Un outil a répondu en erreur pendant le run.'],
    ['corrections', 'correction', 'Tu as refusé un outil, interrompu Claude, ou envoyé un message en plein tour.'],
    ['nudges', 'relance', 'Tu as écrit à Claude pendant le run sans le corriger : une précision, un « continue ».'],
  ];
  const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
  const timeText = (ms) => new Date(ms).toLocaleString(claudar.locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  // One skill full screen: every run on the period, with its session, its cost and what went wrong.
  async function openFlow(r) {
    const body = claudar.reader({ glyph: '↯', title: r.skill, chips: [plural(r.runs, 'run'), `médiane ${durationText(r.medianMs) ?? '—'}`, `${formatTokens(r.totalWeighted)} tokens au total`, r.unattended ? 'lancé par des scripts' : null] });
    body.replaceChildren(claudar.el('div', { class: 'reader-loading' }, claudar.skeleton({ count: 5, label: 'Lecture des runs' })));
    const from = Date.now() - flowsRange * DAY_MS;
    const res = await ask(claudar.api.get(`/runs?skill=${encodeURIComponent(r.skill)}&from=${from}&to=${Date.now()}`));
    if (!res.ok) return body.replaceChildren(claudar.el('p', { class: 'muted' }, 'Les runs n’ont pas pu être lus.'));
    const runs = res.data.filter((x) => x.unattended === r.unattended);
    const maxMs = Math.max(1, ...runs.map((x) => x.endedAt - x.startedAt));
    const titleOf = (id) => [...(sessionRows?.attended ?? []), ...(sessionRows?.unattended ?? [])].find((x) => x.sessionId === id) ?? null;
    const totals = Object.fromEntries(FLOW_SIGNALS.map(([k]) => [k, runs.filter((x) => x[k] > 0).length]));
    body.replaceChildren(claudar.el('div', { class: 'flow-detail' },
      claudar.el('div', { class: 'flow-signals' }, ...FLOW_SIGNALS.map(([k, word, hint]) => claudar.el('div', { class: `flow-signal${totals[k] ? ' has' : ''}`, title: hint },
        claudar.el('strong', {}, `${runs.length ? Math.round((totals[k] / runs.length) * 100) : 0} %`), claudar.el('span', {}, 'des runs avec ', word), claudar.el('small', {}, hint)))),
      runs.length ? claudar.el('ol', { class: 'flow-runs' }, ...claudar.ui.pager(runs, { key: `flow:${r.skill}`, render: (x) => {
        const row = titleOf(x.sessionId);
        const ms = x.endedAt - x.startedAt;
        return claudar.el('li', { class: FLOW_SIGNALS.some(([k]) => x[k]) ? 'bumpy' : '' },
          claudar.el('div', { class: 'fr-when' }, claudar.el('b', {}, timeText(x.startedAt)), claudar.el('span', { class: 'muted' }, row?.title ?? `session ${x.sessionId.slice(0, 8)}`)),
          claudar.el('div', { class: 'fr-bar', title: durationText(ms) ?? '' }, claudar.el('i', { style: `width:${Math.max(2, Math.round((ms / maxMs) * 100))}%` })),
          claudar.el('span', { class: 'num fr-dur' }, durationText(ms) ?? '—'),
          claudar.el('span', { class: 'num fr-tok' }, formatTokens(x.weighted)),
          claudar.el('span', { class: 'fr-flags' }, ...FLOW_SIGNALS.filter(([k]) => x[k]).map(([k, word, hint]) => claudar.ui.chip(claudar.el('span', {}, `${x[k]} `, x[k] > 1 ? `${word}s` : word), { class: `flag-${k}`, title: hint }))),
          row ? claudar.ui.button('Ouvrir la session', { size: 'sm', onclick: () => { document.getElementById('reader-dialog')?.close(); claudar.show(x.sessionId); } }) : claudar.el('span', { class: 'muted fr-gone', title: 'La session n’est plus dans la liste' }, 'fermée'));
      } })) : claudar.el('p', {}, 'Aucun run sur la période.')));
  }

  function flowsPanel() {
    if (!flowsCache) {
      loadFlows();
      return shell(claudar.skeleton({ kind: 'lines', count: 5, label: 'Chargement des flows' }));
    }
    if (flowsCache.hasFailed) {
      return shell(claudar.ui.empty('Les flows n’ont pas pu être lus.'), claudar.ui.button('Réessayer', { size: 'sm', onclick: () => { flowsCache = null; claudar.rerender(); } }));
    }
    const range = claudar.el('select', { onchange: (e) => { flowsRange = Number(e.target.value); flowsCache = null; claudar.rerender(); } }, ...[[1, '24 h'], [7, '7 jours'], [30, '30 jours'], [90, '90 jours']].map(([v, l]) => claudar.el('option', { value: String(v), selected: v === flowsRange || null }, l)));
    const rows = flowsCache.summary.slice(0, 40);
    return shell(range, rows.length
      ? claudar.el('div', { class: 'scroll-x' }, claudar.el('table', { class: 'flows-table' }, claudar.el('thead', {}, claudar.el('tr', {}, claudar.el('th', {}, 'Skill'), claudar.el('th', { class: 'num' }, 'Runs'), claudar.el('th', { class: 'num opt' }, 'Durée'), claudar.el('th', { class: 'num' }, 'Tokens'), claudar.el('th', { class: 'num opt', title: 'Runs avec erreur / correction' }, 'Err/Corr'))),
        claudar.el('tbody', {}, ...rows.map((r) => claudar.el('tr', { class: 'flow-row', tabindex: '0', title: 'Voir chaque run', onclick: () => openFlow(r), onkeydown: (e) => { if (e.key === 'Enter') openFlow(r); } }, claudar.el('td', {}, r.skill, r.unattended ? claudar.ui.chip('⏱', { title: 'Lancé par des scripts' }) : ''), claudar.el('td', { class: 'num' }, String(r.runs)), claudar.el('td', { class: 'num opt' }, durationText(r.medianMs)), claudar.el('td', { class: 'num', title: `Total ${formatTokens(r.totalWeighted)}` }, formatTokens(r.medianWeighted)), claudar.el('td', { class: 'num opt' }, `${Math.round(r.errorRate * 100)}/${Math.round(r.correctionRate * 100)} %`))))))
      : claudar.el('p', { class: 'muted' }, flowsCache.scan?.running ? 'Indexation en cours…' : 'Aucun run sur la période.'));
  }


  claudar.on('rows', (value) => { sessionRows = value; });
  claudar.on('flows', () => { flowsCache = null; claudar.rerender(); });
  return { render: flowsPanel };
}
