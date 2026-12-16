import { repoOf, skillsOf } from './web/lib.js';

export default function register(claudar) {
  const { el } = claudar;
  const { card: uiCard, chip: uiChip, empty: uiEmpty, pager: uiPager } = claudar.ui;
  const shell = (...body) => el('section', { class: 'addon addon-skills', 'data-addon': 'skills' }, ...body);
  const countChip = (n) => el('span', { class: 'count' }, String(n));

  const cardOf = ([name, list]) => {
    const home = list.find((c) => c.home)?.home;
    const from = [...new Set(list.map((c) => repoOf(c.cwd, claudar.profile()).label))];
    const agents = [...new Set(list.filter((c) => c.by).map((c) => c.by))];
    const isCommand = list.every((c) => c.via === 'command');
    return uiCard([el('header', {}, el('h4', {}, isCommand ? `/${name}` : name), countChip(list.length)), el('dl', { class: 'skill-facts' },
      el('dt', {}, 'Défini'), el('dd', {}, home ? uiChip(home.label, { class: `home-${home.kind}` }) : '—'),
      el('dt', {}, 'Appelé depuis'), el('dd', {}, ...uiPager(from, { key: `skill-from:${name}`, render: (f) => uiChip(f) })),
      el('dt', {}, 'Par'), el('dd', {}, list.some((c) => !c.by) ? uiChip(isCommand ? 'toi (commande)' : 'la session') : '', ...uiPager(agents, { key: `skill-by:${name}`, render: (a) => uiChip(`⑂ ${a}`, { class: 'agent', title: 'Sous-agent' }) })))], { tag: 'article', class: 'skill-card' });
  };

  return {
    live: true,
    render() {
      const skills = skillsOf(claudar.view());
      if (!skills.length) return shell(uiEmpty('Aucun skill appelé dans cette session.', { class: 'addon-empty-state' }));
      return shell(...uiPager(skills, { key: 'skills', render: cardOf }));
    },
  };
}
