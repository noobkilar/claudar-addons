import { STATE_LABEL, countConnected, splitConnectors } from './web/lib.js';

export default function register(claudar) {
  const { el } = claudar;

  const toolsText = (n) => (!n ? 'actif' : n > 1 ? `${n} outils` : `${n} outil`);
  const leadText = (n) => (n > 1 ? `${n} connecteurs actifs dans cette session, tels que Claude Code les a annoncés.` : `${n} connecteur actif dans cette session, tels que Claude Code les a annoncés.`);

  const row = (x) => el('div', { class: `conn conn-${x.state}`, title: x.why ?? '' },
    el('span', { class: 'conn-dot', 'aria-hidden': 'true' }),
    el('span', { class: 'conn-name' }, x.name),
    el('span', { class: 'conn-meta' }, x.state === 'connected' ? toolsText(x.tools) : STATE_LABEL[x.state]));

  const list = (controls) => {
    const { active, signin } = splitConnectors(controls);
    if (!active.length && !signin.length) return [el('p', { class: 'pop-note' }, 'Aucun connecteur annoncé par la session.')];
    return [...active.map(row), signin.length ? el('details', { class: 'conn-more' }, el('summary', {}, signin.length > 1 ? `${signin.length} autres connecteurs claude.ai, non connectés` : `${signin.length} autre connecteur claude.ai, non connecté`), ...signin.map(row)) : ''];
  };

  function render() {
    const controls = claudar.controls();
    const count = countConnected(controls);
    return el('div', { class: 'addon-connectors', 'data-addon': 'connectors' },
      controls ? el('p', { class: 'muted settings-lead' }, leadText(count)) : claudar.skeleton({ kind: 'rows', count: 3, label: 'Chargement des connecteurs' }),
      controls ? el('div', { class: 'conn-list' }, ...list(controls)) : '');
  }

  // The list is redrawn in place when the controls load or change, keeping the folded group as it was.
  claudar.on('controls', () => {
    const node = document.querySelector('[data-addon=connectors]');
    if (!node) return;
    const wasOpen = node.querySelector('.conn-more')?.open;
    const next = render();
    if (wasOpen) next.querySelector('.conn-more')?.setAttribute('open', '');
    node.replaceWith(next);
  });

  return { live: true, render };
}
