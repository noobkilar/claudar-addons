import { contextBreakdownOf, compactGainOf, shareOf, percentText } from './web/lib.js';

const TABLE_LABELS = { 'Memory Files': 'Fichiers mémoire', Skills: 'Skills', 'Custom Agents': 'Agents personnalisés', 'MCP Tools': 'Outils MCP chargés', 'Other MCP tools, by server': 'Outils MCP à la demande, par serveur' };
const WEIGHTED = 'Pondérés comme la limite : relecture du cache à 10 %, écriture du cache à 125 %, le reste à 100 %.';

export default function register(claudar) {
  const { el, formatTokens, relativeTime } = claudar;
  const { button: uiButton, pager: uiPager } = claudar.ui;
  const shell = (...body) => el('section', { class: 'addon addon-stats', 'data-addon': 'stats' }, ...body);
  const h4 = (text, title) => el('h4', { class: 'stats-h', title }, text);

  const dayLabel = (day) => {
    const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const label = new Date(`${day}T12:00:00`).toLocaleDateString(claudar.locale(), { weekday: 'short', day: 'numeric', month: 'short' });
    return day === iso ? `${label} (aujourd'hui)` : label;
  };

  const causeText = (c = {}) => {
    const more = c.others ? ` + ${c.others} autre${c.others > 1 ? 's' : ''}` : '';
    if (c.kind === 'tool') return [el('b', {}, c.name), more, c.label ? el('code', { title: c.label }, c.label) : ''];
    if (c.kind === 'prompt') return [el('b', {}, 'Ton message'), ` « ${c.label?.trim()} »`, more];
    if (c.kind === 'reply') return [el('b', {}, 'Réponse de Claude'), more];
    if (c.kind === 'skill') return [el('b', {}, 'Corps du skill'), el('code', {}, c.name), more];
    if (c.kind === 'injected') return [el('b', {}, 'Ajouté par Claude Code'), ` « ${c.label?.trim()} »`, more];
    if (c.kind === 'image') return [el('b', {}, 'Image'), more];
    return [el('span', { class: 'muted' }, 'Inconnu (rechargement du cache)'), more];
  };

  function shareRing(label, w, hint) {
    const p = shareOf(w);
    return el('div', { class: 'st-ring', title: hint, style: `--p:${p ?? 0}` },
      el('div', { class: 'st-ring-dial' }, el('strong', {}, percentText(p))),
      el('div', { class: 'st-ring-text' }, el('span', {}, label), el('small', {}, w ? `${formatTokens(w.mine)} tokens` : 'pas de lecture')));
  }

  // One growth, full screen: the context before and after, and what was added between the two requests.
  function openGrowth(g) {
    const added = g.added ?? [];
    const total = added.reduce((n, a) => n + a.size, 0) || 1;
    const unexplained = Math.max(0, g.tokens - Math.round(added.reduce((n, a) => n + a.size, 0) / 4));
    const body = claudar.reader({ glyph: '▲', title: `+${formatTokens(g.tokens)} tokens de contexte`, chips: [`${formatTokens(g.before ?? 0)} → ${formatTokens(g.after ?? 0)}`, relativeTime(g.at), added.length ? `${added.length} ajout${added.length > 1 ? 's' : ''}` : null] });
    const jump = (id) => {
      const node = document.querySelector(`.conversation [data-tool-id="${CSS.escape(id)}"]`);
      if (!node) return claudar.toast('Cette entrée n’est plus dans le fil affiché.');
      document.getElementById('reader-dialog').close();
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      node.classList.add('flash');
      setTimeout(() => node.classList.remove('flash'), 1600);
    };
    body.replaceChildren(el('div', { class: 'growth-detail' },
      el('div', { class: 'growth-bar', title: 'Le contexte avant la requête, puis la hausse' },
        el('i', { class: 'before', style: `flex:${g.before ?? 0}` }), el('i', { class: 'added', style: `flex:${g.tokens}` })),
      el('p', { class: 'muted' }, 'Entre deux requêtes, tout ce qui suit est entré dans le contexte. La part de chacun est estimée d’après sa taille en caractères : le transcript ne donne pas les tokens par bloc.'),
      added.length ? el('ol', { class: 'growth-added' }, ...uiPager(added, { key: `growth:${g.at}`, render: (a) => el('li', {},
        el('span', { class: 'ga-share' }, el('i', { style: `width:${Math.max(2, Math.round((a.size / total) * 100))}%` })),
        el('span', { class: 'ga-pct num' }, `${Math.round((a.size / total) * 100)} %`),
        el('span', { class: 'ga-what' }, ...causeText({ ...a.cause, others: 0 })),
        el('span', { class: 'ga-size num' }, `≈ ${formatTokens(Math.round(a.size / 4))}`),
        a.cause?.toolUseId ? uiButton('Voir dans le fil', { size: 'sm', onclick: () => jump(a.cause.toolUseId) }) : '') })) : el('p', {}, 'Rien d’enregistré : la hausse vient d’un rechargement du cache.'),
      unexplained > g.tokens * 0.3 ? el('p', { class: 'growth-unexplained' }, el('b', {}, `≈ ${formatTokens(unexplained)} sans cause dans le transcript. `), 'Les ajouts ci-dessus n’en expliquent qu’une partie : le reste vient d’un cache expiré qu’il a fallu réécrire, ou de contenu que Claude Code ajoute sans l’écrire au transcript (rules, outils, rappels).') : ''));
  }

  // /context in the selected session: no model turn, the report lands in its transcript and here.
  async function measureContext(button) {
    button.disabled = true;
    const res = await claudar.prompt('/context');
    claudar.toast(res.ok ? (res.status === 202 ? '/context partira à la fin du tour en cours.' : 'Mesure demandée : le détail arrive dans quelques secondes.') : 'L’envoi de /context a échoué.');
  }

  function openContextDetail(b) {
    const body = claudar.reader({ glyph: '▦', title: 'Contexte : le détail', chips: [`${formatTokens(b.used)} sur ${formatTokens(b.window)}`, b.model ?? '', b.at ? `mesuré ${relativeTime(b.at)}` : ''].filter(Boolean) });
    body.replaceChildren(el('div', { class: 'ctx-detail' }, ...Object.entries(b.tables).map(([title, t]) => el('section', {},
      el('h4', {}, TABLE_LABELS[title] ?? title, el('span', { class: 'muted' }, ` ${t.rows.length + (t.rest?.count ?? 0)}`)),
      el('ol', {}, ...t.rows.map((r) => {
        const name = r.Path ?? r.Tool ?? r.Server ?? r.Skill ?? r['Agent Type'] ?? Object.values(r)[0];
        const size = r.Tokens ?? r['Tokens if all were loaded'] ?? '';
        const where = r.Type ?? r.Source ?? (r.Tools ? `${r.Tools} outils` : '');
        return el('li', {}, el('span', { class: 'cd-name', title: name }, String(name).replace(/^\/home\/[^/]+/, '~')), el('span', { class: 'cd-where muted' }, where), el('span', { class: 'cd-size num' }, size));
      }), t.rest ? el('li', { class: 'muted' }, el('span', { class: 'cd-name' }, `et ${t.rest.count} autres`), el('span', {}), el('span', { class: 'cd-size num' }, formatTokens(t.rest.tokens))) : '')))));
  }

  function contextSection(view, session) {
    const u = view.usage;
    const b = contextBreakdownOf(u.contextReport, u.contextTokens);
    const button = uiButton(b ? 'Remesurer' : 'Mesurer', { size: 'sm', title: 'Lance /context dans cette session : aucun tour du modèle, son rapport s’ajoute au fil', onclick: (e) => measureContext(e.currentTarget) });
    const head = el('div', { class: 'ctx-head' }, el('span', { class: 'ctx-title' }, 'Contexte de ', el('b', {}, session.title)), button);
    const gain = compactGainOf(u);
    const base = u.baseContext == null ? '' : el('p', { class: 'ctx-base', title: 'La base : le contexte de la première requête de la session (instructions, mémoire, premier message). Une compaction ne descend jamais sous elle.' },
      'Base ', el('b', { class: 'num' }, formatTokens(u.baseContext)),
      ...(u.floorAfterCompact != null ? [' · après la dernière compaction ', el('b', { class: 'num' }, formatTokens(u.floorAfterCompact))] : []),
      ...(gain != null ? [' · une compaction libérerait ', el('b', { class: 'num' }, `≈ ${formatTokens(gain)}`)] : []));
    if (!b) return el('section', { class: 'ctx' }, head, base, el('p', { class: 'muted' }, `${formatTokens(u.contextTokens ?? 0)} dans le contexte. Le détail par catégorie vient de /context : pas encore lancé dans cette session.`));
    const live = b.rows.filter((r) => r.key !== 'Free space');
    return el('section', { class: 'ctx' }, head, base,
      el('div', { class: 'ctx-total' }, el('span', { class: 'ctx-used num' }, formatTokens(b.used)), el('span', { class: 'muted' }, ` sur ${formatTokens(b.window)}`), el('span', { class: 'ctx-pct num' }, `${b.percent} %`)),
      el('div', { class: 'ctx-bar', role: 'img', 'aria-label': `${b.percent} % du contexte utilisé` }, ...live.map((r, i) => el('i', { class: r.key === 'Autocompact buffer' ? 'is-buffer' : `c${i % 8}`, style: `flex:${r.tokens} 0 0`, title: `${r.label} : ${formatTokens(r.tokens)}` })), el('i', { class: 'is-free', style: `flex:${b.rows.at(-1).tokens} 0 0` })),
      el('ul', { class: 'ctx-rows' }, ...b.rows.map((r, i) => el('li', { class: r.key === 'Free space' ? 'is-free' : '' },
        el('span', { class: `dot ${r.key === 'Autocompact buffer' ? 'is-buffer' : r.key === 'Free space' ? 'is-free' : `c${i % 8}`}` }),
        el('span', {}, r.label, r.key === 'Messages' && b.isAdjusted ? el('span', { class: 'muted', title: 'Mesuré par /context, puis ajusté à la taille actuelle du contexte' }, ' ≈') : ''),
        el('span', { class: 'num' }, formatTokens(r.tokens)), el('span', { class: 'num muted' }, `${r.percent} %`)))),
      el('ul', { class: 'ctx-rows is-deferred', title: 'Chargés seulement quand Claude les cherche : ils ne comptent pas tant qu’ils ne sont pas chargés' }, ...b.deferred.map((r) => el('li', {}, el('span', { class: 'dot is-deferred' }), el('span', {}, r.label, el('span', { class: 'muted' }, ' (à la demande)')), el('span', { class: 'num' }, formatTokens(r.tokens)), el('span', {})))),
      el('div', { class: 'ctx-counts' }, ...[['Fichiers mémoire', b.counts.memoryFiles], ['Skills', b.counts.skills], ['Agents personnalisés', b.counts.agents], ['Serveurs MCP', b.counts.mcpServers]].filter(([, n]) => n != null).map(([k, n]) => el('span', {}, el('b', { class: 'num' }, String(n)), ` ${k}`))),
      el('div', { class: 'ctx-foot muted' }, ...(b.at ? [`Mesuré ${relativeTime(b.at)}`, b.isAdjusted ? ', Messages ajusté depuis' : '', '. '] : []), uiButton('Voir le détail', { size: 'sm', onclick: () => openContextDetail(b) })));
  }

  return {
    live: true,
    render() {
      const view = claudar.view();
      const session = claudar.session();
      const parts = [];
      if (!claudar.limits()?.limits) parts.push(el('p', { class: 'muted', style: 'font-size:12px' }, 'Limites : branche claudar-statusline-tap dans la status line (install.sh).'));
      if (view?.usage && session) {
        parts.push(contextSection(view, session));
        const u = view.usage;
        const days = u.byDay ?? [];
        const share = view.limitShare ?? {};
        parts.push(el('div', { class: 'st-hero', title: WEIGHTED },
          el('div', { class: 'st-total' }, el('strong', {}, formatTokens(u.weighted)), el('span', {}, 'tokens pondérés', days.length > 1 ? ` sur ${days.length} jours` : ''), u.pings ? el('small', {}, `dont ${u.pings} pings « au chaud »`) : ''),
          el('div', { class: 'st-rings' },
            shareRing('de la limite 5 h', share.fiveHour, 'Ce qu’elle a dépensé depuis l’ouverture de la fenêtre, sur ce que toutes les sessions y ont dépensé, multiplié par le pourcentage de la limite.'),
            shareRing('de la semaine', share.sevenDay, 'Même calcul sur la fenêtre de 7 jours.'))));
        if (days.length) {
          const max = Math.max(...days.map((d) => d.weighted));
          parts.push(h4('Par jour', WEIGHTED), el('div', { class: 'stats-days' }, ...uiPager(days, { key: 'stats:days', render: (d) => el('div', { class: 'stats-day' },
            el('span', {}, dayLabel(d.day)),
            el('span', { class: 'stats-bar' }, el('i', { style: `width:${Math.max(2, Math.round((d.weighted / max) * 100))}%` })),
            el('span', { class: 'num' }, formatTokens(d.weighted))) })));
        }
        if (u.biggest?.length) {
          const top = u.biggest[0].tokens || 1;
          parts.push(h4('Ce qui a le plus grossi le contexte', 'La hausse du contexte entre deux requêtes. Un clic montre tout ce qui est entré entre les deux.'), el('ol', { class: 'stats-growth' }, ...u.biggest.map((b) => el('li', {}, el('button', { type: 'button', class: 'growth-row', 'data-at': b.at, onclick: () => openGrowth(b), title: 'Voir le détail' },
            el('span', { class: 'gr-top' }, el('span', { class: 'num gr-tokens' }, `+${formatTokens(b.tokens)}`), el('span', { class: 'cause' }, ...causeText(b.cause)), el('span', { class: 'muted gr-when' }, relativeTime(b.at))),
            el('span', { class: 'gr-bar' }, el('i', { style: `width:${Math.max(3, Math.round((b.tokens / top) * 100))}%` })))))));
        }
      }
      return shell(...parts);
    },
  };
}
