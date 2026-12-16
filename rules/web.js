import { repoOf, grouped, ruleName, ruleWhyText, rulesSummaryOf } from './web/lib.js';

export default function register(claudar) {
  const { el } = claudar;
  const { chip: uiChip, empty: uiEmpty, pager: uiPager } = claudar.ui;
  const shell = (...body) => el('section', { class: 'addon addon-rules', 'data-addon': 'rules' }, ...body);
  const countChip = (n) => el('span', { class: 'count' }, String(n));
  const repo = (path) => repoOf(path, claudar.profile());
  const timeOf = (at) => {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(claudar.locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  // A rule full screen: its text rendered, and every time it reached the context with the cause.
  async function openRule(r) {
    const { name } = ruleName(r.path);
    const body = claudar.reader({ glyph: '§', title: name, chips: [r.scope.label, r.count > 1 ? `chargée ${r.count} fois` : 'chargée une fois', repo(r.path).label] });
    body.replaceChildren(el('p', { class: 'muted reader-loading' }, 'Lecture du fichier…'));
    const res = await claudar.rule(r.path);
    const loads = el('ol', { class: 'rule-loads' }, ...uiPager(r.loads, { key: `loads:${r.path}`, render: (l) => el('li', { class: l === r.loads[0] ? 'first' : '' },
      el('span', { class: 'rl-when' }, timeOf(l.at)),
      el('span', { class: 'rl-why' }, ruleWhyText(l.why)),
      l === r.loads[0] ? el('span', { class: 'rl-tag' }, 'ajoutée au contexte') : '') }));
    body.replaceChildren(el('div', { class: 'reader-grid has-panel' },
      res.ok
        ? el('article', { class: 'reader-doc md', html: claudar.markdown(res.data.content.replace(/^---\n[\s\S]*?\n---\n/, '')) })
        : el('div', { class: 'reader-missing muted', style: 'padding:24px' }, el('p', {}, 'Fichier illisible ou hors des dossiers permis.')),
      el('aside', { class: 'reader-panel rule-side' },
        el('div', { class: 'rule-side-in' },
          el('h4', {}, 'Comment elle est chargée'),
          el('p', { class: 'muted' }, r.scope.hint),
          el('h4', {}, 'Chargements'),
          r.count > 1 ? el('p', { class: 'muted' }, 'La première fois l’a ajoutée au contexte. Les suivantes la remettent après un compactage ou une reprise, quand le contexte repart de zéro.') : '',
          loads,
          el('p', { class: 'rule-path' }, r.path)))));
  }

  return {
    live: true,
    render() {
      const list = rulesSummaryOf(claudar.view()?.rules ?? []);
      if (!list.length) return shell(uiEmpty('Aucune rule chargée dans cette session.', { class: 'addon-empty-state' }));
      const groups = grouped(list, (r) => repo(r.path));
      const byScope = (k) => list.filter((r) => r.scope.key === k).length;
      return shell(el('div', { class: 'addon-summary' },
          el('div', {}, el('strong', {}, String(list.length)), list.length > 1 ? ' fichiers' : ' fichier'),
          el('div', { title: 'Chargées d’office partout' }, el('strong', {}, String(byScope('global'))), byScope('global') > 1 ? ' globales' : ' globale'),
          el('div', { title: 'Chargées d’office dans ce repo' }, el('strong', {}, String(byScope('repo'))), ' repo'),
          el('div', { title: 'Chargées en lisant un fichier qui correspond' }, el('strong', {}, String(byScope('path'))), ' par chemin')),
        ...groups.map((g) => el('section', { class: 'group' },
          el('h4', { class: 'group-head' }, g.label, countChip(g.items.length)),
          el('ul', { class: 'tidy-list rule-list' }, ...uiPager(g.items.sort((a, b) => ruleName(a.path).name.localeCompare(ruleName(b.path).name)), { key: `rules:${g.key}`, render: (r) => {
            const { name, where } = ruleName(r.path);
            return el('li', {}, el('button', { type: 'button', class: 'rule-row', title: `${r.path}\nOuvrir la rule`, onclick: () => openRule(r) },
              el('span', { class: 'rule-top' },
                el('span', { class: 'item-name' }, name), where ? el('span', { class: 'item-where' }, where) : '',
                r.count > 1 ? el('span', { class: 'rule-count', title: `${r.count} chargements : le premier l’a ajoutée, les autres la remettent après un compactage ou une reprise` }, `×${r.count}`) : '',
                uiChip(r.scope.label, { class: `scope-${r.scope.key}`, title: r.scope.hint })),
              el('span', { class: 'rule-why' }, ruleWhyText(r.first.why))));
          } })))));
    },
  };
}
