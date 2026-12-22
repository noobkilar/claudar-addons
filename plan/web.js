// Keeps the children that would draw the same, so that a redraw with nothing new touches nothing.
const fieldsOf = (node) => JSON.stringify([...(node.querySelectorAll?.('input, textarea, select') ?? [])].map((f) => [f.value, f.checked]));
function patchChildren(root, nodes) {
  const wanted = nodes.filter(Boolean);
  wanted.forEach((node, i) => {
    const old = root.childNodes[i];
    if (!old) root.append(node);
    else if (old !== node && !(old.isEqualNode?.(node) && fieldsOf(old) === fieldsOf(node))) root.replaceChild(node, old);
  });
  while (root.childNodes.length > wanted.length) root.childNodes[root.childNodes.length - 1].remove();
}

export default function register(claudar) {
  const jiraLinkOf = (key) => {
    const site = claudar.profile?.()?.jiraSite;
    return site && key ? `${String(site).replace(/\/+$/, '')}/browse/${key}` : null;
  };
  // The Plan addon, for the selected session: the superpowers plan or spec it follows, where the
  // SDD ledger says it is, its tickets from spec-tracker, and Claude's own task list. Polled while
  // on screen.
  const PLAN_POLL_MS = 5_000;
  let pvNode = null;
  let pvTimer = null;
  let pvFor = null;
  let pvData = null;
  const pvChosen = new Map();
  const pvOpen = new Set();
  const PV_REMAINING_KEY = 'planRemainingOnly';
  let pvPickerOpen = false;
  let pvLoadingPath = null;

  const pvName = (path) => {
    const parts = path.split('/');
    const file = parts.pop();
    const name = /^(spec|plan|qa)\.md$/.test(file) ? parts.pop() : file.replace(/\.md$/, '');
    return name.replace(/^\d{4}-\d{2}-\d{2}-/, '');
  };
  const PV_STATUS = { completed: '✓', in_progress: '●', pending: '○' };

  function pvTickets(tracker) {
    const tickets = tracker?.tickets ?? [];
    if (!tickets.length) return '';
    return claudar.el('div', { class: 'pv-tickets' }, ...claudar.ui.pager(tickets, { key: 'plan:tickets', render: (t) => claudar.el('div', { class: 'pv-ticket' },
      jiraLinkOf(t.key) ? claudar.el('a', { class: 'pv-key', href: jiraLinkOf(t.key), target: '_blank', rel: 'noopener' }, t.key) : claudar.el('span', { class: 'pv-key' }, t.key),
      claudar.el('span', { class: `pv-jira${t.jiraDone ? ' is-done' : ''}` }, t.jira ?? '?'),
      ...Object.entries(t.perRepo ?? {}).map(([repo, r]) => claudar.el('span', { class: 'pv-repo', title: repo },
        repo,
        r.branch ? claudar.el('code', {}, r.branch) : '',
        r.mr ? claudar.el('a', { href: r.mr.url, target: '_blank', rel: 'noopener', class: `pv-mr is-${r.mr.state}` }, String(r.mr.url).includes('/pull/') ? `PR ${r.mr.state}` : `MR ${r.mr.state}`) : '',
        r.citedInMain ? claudar.el('span', { class: 'pv-main', title: 'Le ticket est cité dans main' }, 'main') : ''))) }));
  }

  const PV_KINDS = { spec: 'Spec', plan: 'Plan', qa: 'QA' };
  const pvKindOf = (p) => PV_KINDS[p.kind];

  // The plans and specs the session touched, as a menu above the card like Effets' categories. Locked
  // with a loader while the chosen one loads, so a second pick cannot race the first.
  function pvPicker(plans, plan) {
    const isLoading = Boolean(pvLoadingPath);
    const shownPath = pvLoadingPath ?? plan.path;
    const shown = plans.find((p) => p.path === shownPath) ?? plan;
    const choose = (path) => {
      pvPickerOpen = false;
      if (path === plan.path) { pvPaint(); return; }
      pvChosen.set(pvFor, path);
      pvLoadingPath = path;
      pvPaint();
      pvLoad();
    };
    const menu = claudar.el('div', { class: 'fx-pick-menu pv-pick-menu', role: 'listbox', hidden: !pvPickerOpen || isLoading || null },
      ...plans.map((p) => {
        const isOn = p.path === plan.path;
        return claudar.el('button', { type: 'button', class: `fx-pick-opt${isOn ? ' on' : ''}`, role: 'option', 'aria-selected': String(isOn), title: p.path, onclick: () => choose(p.path) },
          claudar.el('span', { class: 'pv-pick-kind' }, pvKindOf(p)), claudar.el('span', { class: 'fx-pick-name' }, pvName(p.path)));
      }));
    const button = claudar.el('button', { type: 'button', class: 'fx-pick-btn pv-pick-btn', 'aria-haspopup': 'listbox', 'aria-expanded': String(pvPickerOpen && !isLoading), 'aria-busy': String(isLoading), disabled: isLoading || null,
      title: isLoading ? 'Chargement du plan choisi' : 'Les plans et specs que la session a touchés',
      onclick: () => { pvPickerOpen = !pvPickerOpen; pvPaint(); } },
    `${pvKindOf(shown)} : `, claudar.el('b', {}, pvName(shown.path)),
    isLoading ? claudar.el('span', { class: 'pv-pick-spin', 'aria-hidden': 'true' }) : claudar.el('span', { class: 'fx-pick-chev', 'aria-hidden': 'true' }, '▾'));
    return claudar.el('div', { class: 'pv-nav' }, claudar.el('div', { class: 'fx-pick pv-pick' }, button, menu));
  }

  document.addEventListener('click', (ev) => {
    if (!pvPickerOpen || ev.target.closest?.('.pv-pick')) return;
    pvPickerOpen = false;
    pvPaint();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !pvPickerOpen) return;
    pvPickerOpen = false;
    pvPaint();
  });

  function pvTaskList(list) {
    if (!list.length) return '';
    const done = list.filter((t) => t.status === 'completed').length;
    return claudar.el('section', { class: 'pv-todos' },
      claudar.el('h4', {}, 'Tâches de Claude', claudar.el('span', { class: 'pv-count' }, `${done} sur ${list.length}`)),
      claudar.el('ul', {}, ...claudar.ui.pager(list, { key: 'plan:todos', render: (t) => claudar.el('li', { class: `is-${t.status}` }, claudar.el('span', { class: 'pv-mark' }, PV_STATUS[t.status] ?? '○'), t.text) })));
  }

  function pvTask(task, isCurrent) {
    const key = `${pvData.plan.path}#${task.n}`;
    const isOpen = pvOpen.has(key) || (isCurrent && !pvOpen.has(`${key}:closed`));
    const toggle = () => {
      if (isOpen) { pvOpen.delete(key); pvOpen.add(`${key}:closed`); } else { pvOpen.add(key); pvOpen.delete(`${key}:closed`); }
      pvPaint();
    };
    const state = task.isDone ? 'is-done' : isCurrent ? 'is-current' : 'is-todo';
    return claudar.el('li', { class: `pv-task ${state}${isOpen ? ' is-open' : ''}` },
      claudar.el('button', { type: 'button', class: 'pv-task-head', onclick: toggle, 'aria-expanded': String(isOpen) },
        claudar.el('span', { class: 'pv-mark' }, task.isDone ? '✓' : isCurrent ? '●' : '○'),
        claudar.el('span', { class: 'pv-n' }, `Tâche ${task.n}`),
        claudar.el('span', { class: 'pv-title' }, task.title),
        task.steps.length && !task.isDone ? claudar.el('span', { class: 'pv-steps', title: 'Étapes cochées dans le plan' }, `${task.checked}/${task.steps.length}`) : '',
        task.notes.length ? claudar.el('span', { class: 'pv-rulings', title: 'Décisions prises dans le registre' }, `${task.notes.length} déc.`) : ''),
      isOpen ? claudar.el('div', { class: 'pv-task-body' },
        task.commits ? claudar.el('p', { class: 'pv-done-line' }, claudar.el('code', {}, task.commits), ' ', task.tests ?? '') : '',
        task.steps.length ? claudar.el('ul', { class: 'pv-step-list' }, ...claudar.ui.pager(task.steps, { key: `plan:${key}:steps`, render: (s) => claudar.el('li', { class: s.isChecked ? 'is-checked' : '', ...(s.detail ? { title: s.detail } : {}) }, s.text) })) : '',
        ...claudar.ui.pager(task.notes, { key: `plan:${key}:notes`, render: (n) => claudar.el('p', { class: 'pv-ruling' }, n.text) })) : '');
  }

  function pvPaint() {
    if (!pvNode) return;
    const { plans, plan, taskList } = pvData;
    if (!plan && !taskList.length) {
      pvNode.replaceChildren(claudar.ui.empty('Cette session n’a lu aucun plan ni spec (docs/superpowers/), et n’a pas de liste de tâches.', { class: 'addon-empty-state' }));
      return;
    }
    const parts = [];
    if (plan && plans.length > 1) parts.push(pvPicker(plans, plan));
    if (plan) {
      const total = plan.tasks.length;
      const current = plan.tasks.find((t) => !t.isDone);
      parts.push(claudar.el('header', { class: 'pv-head' },
        plans.length > 1 ? '' : claudar.el('span', { class: 'pv-kind' }, pvKindOf(plan)),
        claudar.el('h3', { class: 'pv-plan-title', title: plan.path }, plan.title ?? pvName(plan.path)),
        claudar.el('p', { class: 'pv-meta' }, [plan.repo, plan.hasLedger ? 'registre SDD' : 'sans registre', plan.at ? `touché ${claudar.relativeTime(plan.at)}` : ''].filter(Boolean).join(' · ')),
        plan.goal ? claudar.el('p', { class: 'pv-goal', title: 'Afficher tout le but', onclick: (e) => e.currentTarget.classList.toggle('is-full') }, plan.goal) : '',
        total ? claudar.el('div', { class: 'pv-progress', title: `${plan.doneCount} tâches terminées sur ${total}` },
          claudar.el('div', { class: 'pv-bar' }, claudar.el('span', { style: `width:${Math.round((plan.doneCount / total) * 100)}%` })),
          claudar.el('span', { class: 'pv-count' }, `${plan.doneCount} / ${total}`)) : '',
        pvTickets(plan.tracker)));
    }
    parts.push(pvTaskList(taskList));
    if (plan?.tasks.length) {
      const current = plan.tasks.find((t) => !t.isDone);
      const isRemainingOnly = claudar.recall(PV_REMAINING_KEY, false) === true;
      const shown = isRemainingOnly ? plan.tasks.filter((t) => !t.isDone) : plan.tasks;
      parts.push(claudar.el('label', { class: 'head-switch pv-remaining', title: 'Cacher les tâches terminées' },
        claudar.el('input', { type: 'checkbox', role: 'switch', checked: isRemainingOnly ? '' : null, onchange: (ev) => { claudar.remember(PV_REMAINING_KEY, ev.target.checked); pvPaint(); } }),
        claudar.el('span', { class: 'head-switch-track', 'aria-hidden': 'true' }), 'Restantes seulement', claudar.el('span', { class: 'pv-count' }, String(plan.tasks.length - plan.doneCount))));
      const pagerKey = `plan:${plan.path}`;
      claudar.ui.pager.reveal(pagerKey, shown, (t) => t === current);
      parts.push(shown.length
        ? claudar.el('ol', { class: 'pv-tasks' }, ...claudar.ui.pager(shown, { key: pagerKey, render: (t) => pvTask(t, t === current) }))
        : claudar.ui.empty('Toutes les tâches du plan sont terminées.', { class: 'addon-empty-state' }));
    }
    for (const group of plan?.loose ?? []) {
      parts.push(claudar.el('section', { class: 'pv-loose' }, claudar.el('h4', {}, group.heading),
        claudar.el('ul', { class: 'pv-step-list' }, ...claudar.ui.pager(group.items, { key: `plan:${plan.path}:${group.heading}`, render: (s) => claudar.el('li', { class: s.isChecked ? 'is-checked' : '', ...(s.detail ? { title: s.detail } : {}) }, s.text) }))));
    }
    if (plan?.finals?.length) {
      parts.push(claudar.el('details', { class: 'pv-finals' }, claudar.el('summary', {}, `Revue finale (${plan.finals.length})`),
        ...claudar.ui.pager(plan.finals, { key: `plan:${plan.path}:finals`, render: (n) => claudar.el('p', { class: 'pv-ruling' }, n.text) })));
    }
    pvNode.classList.toggle('is-loading', Boolean(pvLoadingPath));
    patchChildren(pvNode, parts);
  }

  async function pvLoad() {
    const sessionId = pvFor;
    if (!sessionId) return;
    const wanted = pvChosen.get(sessionId);
    const res = await claudar.api.get(`/plan?sessionId=${encodeURIComponent(sessionId)}${wanted ? `&path=${encodeURIComponent(wanted)}` : ''}`).catch(() => ({ ok: false }));
    if (sessionId !== pvFor || wanted !== pvChosen.get(sessionId)) return;
    if (pvLoadingPath === wanted) pvLoadingPath = null;
    if (!res.ok) {
      // The poll asks again: what was read before stays on screen.
      if (pvData) pvPaint();
      else pvNode.replaceChildren(claudar.ui.empty('Le plan n’a pas pu être lu.', { class: 'addon-empty-state' }));
      return;
    }
    pvData = res.data;
    pvPaint();
  }

  function planAddon() {
    const view = claudar.viewId?.() ?? claudar.session()?.id ?? null;
    const sessionId = view && !String(view).includes(':') ? view : null;
    if (sessionId !== pvFor) { pvFor = sessionId; pvData = null; pvNode = null; pvLoadingPath = null; pvPickerOpen = false; }
    if (!sessionId) return claudar.el('section', { class: 'addon addon-plan', 'data-addon': 'plan' }, claudar.ui.empty('Choisis une session.', { class: 'addon-empty-state' }));
    if (!pvNode) pvNode = claudar.el('div', { class: 'pv-body' }, claudar.skeleton({ count: 4, label: 'Lecture du plan' }));
    if (pvData) pvPaint();
    else pvLoad();
    if (!pvTimer) pvTimer = setInterval(() => { if (pvNode?.isConnected && !document.hidden) pvLoad(); else if (!pvNode?.isConnected) { clearInterval(pvTimer); pvTimer = null; } }, PLAN_POLL_MS);
    return claudar.el('section', { class: 'addon addon-plan', 'data-addon': 'plan' }, pvNode);
  }

  return { render: planAddon };
}
