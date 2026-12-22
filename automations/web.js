export default function register(claudar) {
  const option = (value, label) => claudar.el('option', { value }, label);
  let automationsCache = null;
  let sessionRows = null;
  const selectedRow = () => {
    const id = claudar.session()?.id;
    return [...(sessionRows?.attended ?? []), ...(sessionRows?.unattended ?? [])].find((r) => r.sessionId === id) ?? null;
  };
  const shell = (...body) => claudar.el('section', { class: 'addon addon-automations', 'data-addon': 'automations' }, ...body);
  const EVENT_LABEL = { turn_end: 'un tour se termine', blocked: 'la session se bloque', reply_matches: 'la réponse contient', session_closed: 'la session est fermée' };
  const ACTION_LABEL = { notify: 'me notifier', start: 'lancer un nouveau Claude', prompt: 'envoyer un prompt à la même session' };

  // One text node per piece: the English layer translates them one by one.
  const summaryOf = ({ when, then, once }) => [
    `Quand ${EVENT_LABEL[when.event]}`,
    when.pattern ? ` « ${when.pattern} »` : '',
    when.repo ? ` (repo ${when.repo})` : when.subjectKey ? ` (sujet ${when.subjectKey})` : when.sessionId ? ' (une session)' : '',
    ', ',
    ...[then].flat().flatMap((step, i) => [i ? ', puis ' : '', ACTION_LABEL[step.action], step.repo ? ` dans le repo ${step.repo}` : '']),
    once ? ', une fois' : '',
    '.',
  ];

  const ask = (request) => request.catch(() => ({ ok: false }));

  async function loadAutomations() {
    const res = await ask(claudar.api.get('/rules'));
    automationsCache = res.ok ? res.data : { hasFailed: true };
    claudar.rerender();
  }

  const clockOf = (iso) => new Date(iso).toLocaleTimeString(claudar.locale(), { hour: '2-digit', minute: '2-digit' });

  const addRepoOptions = (select, repos) => {
    const known = new Set([...select.options].map((o) => o.value));
    select.append(...repos.filter((name) => !known.has(name)).map((name) => option(name, name)));
  };

  function automationStep({ step, repos, onChange, onRemove }) {
    const action = claudar.el('select', {}, ...Object.entries(ACTION_LABEL).map(([v, l]) => option(v, `Alors ${l}`)));
    const repo = claudar.el('select', {}, option('', 'Même repo que la session'), step?.repo ? option(step.repo, step.repo) : '');
    repos.then((names) => addRepoOptions(repo, names));
    const title = claudar.el('input', { placeholder: 'Titre de la session lancée (facultatif)', maxlength: '60', value: step?.title ?? '' });
    const prompt = claudar.el('textarea', { rows: '3', placeholder: 'Prompt ({{title}}, {{subject}}, {{lastReply}}, {{session}})' });
    const text = claudar.el('input', { placeholder: 'Texte de la notification', value: step?.text ?? '' });
    const remove = claudar.ui.button('Retirer cette action', { size: 'sm', onclick: () => onRemove() });
    const node = claudar.el('div', { class: 'rule-step' }, action, repo, title, prompt, text, remove);
    action.value = step?.action ?? 'notify';
    repo.value = step?.repo ?? '';
    prompt.value = step?.prompt ?? '';
    const sync = () => {
      repo.hidden = title.hidden = action.value !== 'start';
      prompt.hidden = action.value === 'notify';
      text.hidden = action.value !== 'notify';
    };
    action.addEventListener('change', () => { sync(); onChange(); });
    sync();
    return { node, remove, isNotify: () => action.value === 'notify', value: () => ({ action: action.value, repo: repo.value, title: title.value, prompt: prompt.value, text: text.value }) };
  }

  const freshRule = async (id) => {
    const res = await ask(claudar.api.get('/rules'));
    const rule = res.ok ? res.data.rules.find((r) => r.id === id) : null;
    if (!rule) claudar.toast('Cet automatisme n’a pas pu être relu.');
    return rule;
  };

  async function saveRuleFromPage(rule) {
    const res = await ask(claudar.api.post('/rules', rule));
    if (!res.ok) {
      claudar.toast(res.data?.message?.includes('needs a session') ? 'Il faut viser une session, un sujet ou un repo.' : res.data?.message?.includes('one prompt') ? 'Un seul prompt par automatisme, sauf à la fermeture.' : 'Automatisme refusé.');
      return false;
    }
    if (res.data?.cappedUntil) claudar.toast(`Plafond horaire atteint : rien ne se déclenchera avant ${clockOf(res.data.cappedUntil)}.`);
    automationsCache = null;
    return true;
  }

  function automationForm({ editing = null, onDone }) {
    const row = selectedRow();
    const when = editing?.when ?? {};
    const repos = ask(claudar.api.get('/repos')).then((res) => {
      if (!res.ok) claudar.toast('La liste des repos n’a pas pu être lue.');
      return res.ok ? res.data.repos : [];
    });
    const form = claudar.el('form', {});
    const event = claudar.el('select', { name: 'event' }, ...Object.entries(EVENT_LABEL).map(([v, l]) => option(v, `Quand ${l}`)));
    event.value = when.event ?? 'turn_end';
    const pattern = claudar.el('input', { name: 'pattern', placeholder: 'Texte ou regex (ex. PR ouverte)', value: when.pattern ?? '' });
    const isOtherSession = Boolean(when.sessionId) && when.sessionId !== row?.sessionId;
    const isOtherSubject = Boolean(when.subjectKey) && when.subjectKey !== row?.subject?.key;
    const scope = claudar.el('select', { name: 'scope' },
      option('any', 'Dans n’importe quelle session'),
      row ? option('session', `Dans « ${row.title} »`) : '',
      isOtherSession ? option('rule-session', 'Dans la session déjà visée') : '',
      row?.subject ? option('subject', `Sur le sujet ${row.subject.label}`) : '',
      isOtherSubject ? option('rule-subject', `Sur le sujet ${when.subjectKey}`) : '',
      option('repo', 'Dans un repo'));
    scope.value = when.sessionId ? (isOtherSession ? 'rule-session' : 'session') : when.subjectKey ? (isOtherSubject ? 'rule-subject' : 'subject') : when.repo ? 'repo' : 'any';
    const scopeRepo = claudar.el('select', { name: 'scopeRepo' }, when.repo ? option(when.repo, when.repo) : '');
    repos.then((names) => addRepoOptions(scopeRepo, names));
    const name = claudar.el('input', { name: 'name', placeholder: 'Nom de l’automatisme', value: editing?.name ?? '' });
    const once = claudar.el('input', { type: 'checkbox', name: 'once', checked: editing?.once || null });
    const scopeHint = claudar.el('p', { class: 'muted', hidden: true }, 'Lancer ou relancer une session demande une session, un sujet ou un repo.');
    const closeHint = claudar.el('p', { class: 'muted', hidden: true }, 'Avec « Fermer » : les prompts s’ajoutent à la vérification de fermeture, le reste part une fois l’onglet fermé. « Fermer sans vérifier » ne déclenche rien.');
    const steps = [];
    const list = claudar.el('div', {});
    const add = claudar.ui.button('Ajouter une action', { size: 'sm', onclick: () => addStep() });
    const sync = () => {
      const isClose = event.value === 'session_closed';
      const needsScope = !isClose && !steps.every((s) => s.isNotify());
      scope.querySelector('option[value=any]').disabled = needsScope;
      if (needsScope && scope.value === 'any') scope.value = scope.querySelector('option[value=session], option[value=subject]')?.value ?? 'any';
      scopeHint.hidden = !needsScope || scope.value !== 'any';
      closeHint.hidden = !isClose;
      pattern.hidden = event.value !== 'reply_matches';
      scopeRepo.hidden = scope.value !== 'repo';
      add.hidden = steps.length >= 5;
      for (const s of steps) s.remove.hidden = steps.length === 1;
    };
    const addStep = (step) => {
      const added = automationStep({ step, repos, onChange: sync, onRemove: () => { steps.splice(steps.indexOf(added), 1); added.node.remove(); sync(); } });
      steps.push(added);
      list.append(added.node);
      sync();
    };
    event.addEventListener('change', sync);
    scope.addEventListener('change', sync);
    for (const step of editing ? [editing.then].flat() : [undefined]) addStep(step);
    form.append(name, event, pattern, scope, scopeRepo, scopeHint, closeHint, list, add, claudar.el('label', {}, once, ' Une seule fois'),
      claudar.el('div', { class: 'rule-acts' },
        claudar.ui.button(editing ? 'Enregistrer' : 'Ajouter', { tone: 'primary', type: 'submit' }),
        editing ? claudar.ui.button('Annuler', { onclick: onDone }) : ''));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      // Read again: a /clear may have moved the rule's session since the form was opened.
      const current = editing ? (await freshRule(editing.id)) ?? editing : null;
      const rule = {
        id: current?.id,
        isEnabled: current?.isEnabled,
        name: name.value,
        once: once.checked,
        when: {
          event: event.value,
          pattern: pattern.value,
          sessionId: scope.value === 'session' ? row?.sessionId : scope.value === 'rule-session' ? current.when.sessionId : null,
          subjectKey: scope.value === 'subject' ? row?.subject?.key : scope.value === 'rule-subject' ? when.subjectKey : null,
          repo: scope.value === 'repo' ? scopeRepo.value : null,
        },
        then: steps.map((s) => s.value()),
      };
      if (await saveRuleFromPage(rule)) onDone();
    });
    return form;
  }

  // Kept across re-renders of the same session: what is being typed, and whether it is open, survive a
  // refresh. Both forms name the session they were built for, so another session gets new ones.
  let newRuleNode = null;
  let editRule = null;
  let formsBuiltFor = null;

  function ruleState(rule) {
    const { stopped, lastError, cappedUntil } = rule;
    if (!rule.isEnabled && stopped) {
      if (stopped.reason === 'once') return `Coupé après son unique déclenchement, ${claudar.relativeTime(stopped.at)}.`;
      if (stopped.reason === 'error') return `Coupé après 10 essais en une heure, le dernier en échec : ${lastError}`;
      return `Coupé : 10 déclenchements en une heure, ${claudar.relativeTime(stopped.at)}.`;
    }
    if (cappedUntil) return `En attente : plafond horaire atteint, reprend à ${clockOf(cappedUntil)}.`;
    return lastError ? `Dernier déclenchement en échec : ${lastError}` : null;
  }

  const DELETE_CONFIRM_MS = 4_000;
  // Two clicks: the first arms the button for a few seconds.
  function deleteButton(rule, onDeleted) {
    let armed = null;
    const button = claudar.ui.button('Supprimer', { tone: 'danger', size: 'sm', onclick: async () => {
      if (!armed) {
        button.textContent = 'Confirmer la suppression';
        armed = setTimeout(() => { armed = null; button.textContent = 'Supprimer'; }, DELETE_CONFIRM_MS);
        return;
      }
      clearTimeout(armed);
      armed = null;
      button.disabled = true;
      const res = await ask(claudar.api.post('/rules/delete', { id: rule.id }));
      if (res.ok) return onDeleted();
      button.disabled = false;
      button.textContent = 'Supprimer';
      claudar.toast('La suppression a échoué.');
    } });
    return button;
  }

  function ruleCard(r) {
    if (editRule?.id === r.id) return editRule.node;
    const note = ruleState(r);
    const reload = () => { automationsCache = null; claudar.rerender(); };
    return claudar.el('div', { class: 'rule' },
      claudar.el('div', { class: 'rule-title' },
        claudar.ui.switch({ label: 'Activer l’automatisme', isOn: r.isEnabled, onToggle: async () => {
          const current = await freshRule(r.id);
          if (current) await saveRuleFromPage({ ...current, isEnabled: !r.isEnabled });
          reload();
        } }),
        claudar.el('strong', {}, r.name)),
      claudar.el('div', { class: 'muted' }, ...summaryOf(r)),
      note ? claudar.el('div', { class: r.lastError ? 'rule-state is-bad' : 'rule-state' }, note) : '',
      claudar.el('div', { class: 'rule-acts' },
        claudar.ui.button('Modifier', { size: 'sm', onclick: async () => {
          const current = await freshRule(r.id);
          if (!current) return reload();
          const done = () => { editRule = null; reload(); };
          editRule = { id: r.id, node: claudar.el('div', { class: 'rule' }, automationForm({ editing: current, onDone: done })) };
          claudar.rerender();
        } }),
        deleteButton(r, reload)));
  }

  function newRule() {
    return claudar.el('details', {}, claudar.el('summary', {}, 'Nouvel automatisme'), automationForm({ onDone: () => { newRuleNode = null; claudar.rerender(); } }));
  }

  function automationsPanel() {
    if (formsBuiltFor !== claudar.session()?.id) {
      newRuleNode = null;
      editRule = null;
      formsBuiltFor = claudar.session()?.id;
    }
    if (!automationsCache) {
      loadAutomations();
      return shell(claudar.skeleton({ count: 3, label: 'Chargement des automatisations' }));
    }
    if (automationsCache.hasFailed) {
      return shell(claudar.ui.empty('Les automatismes n’ont pas pu être lus.'), claudar.ui.button('Réessayer', { size: 'sm', onclick: () => { automationsCache = null; claudar.rerender(); } }));
    }
    const { rules: list, log } = automationsCache;
    return shell(list.length ? claudar.el('div', {}, ...claudar.ui.pager(list, { key: 'automations', render: ruleCard })) : claudar.ui.empty('Aucun automatisme. Exemple : quand la réponse contient « PR ouverte », lancer un nouveau Claude avec « Relis la PR de cette session ».'),
      newRuleNode ??= newRule(),
      log.length ? claudar.el('details', {}, claudar.el('summary', {}, `Déclenchements récents (${log.length})`), claudar.el('ul', {}, ...claudar.ui.pager(log.slice().reverse(), { key: 'automations:log', render: (l) => claudar.el('li', { class: l.ok ? '' : 'stale' }, `${claudar.relativeTime(l.at)} · ${l.name} · ${l.title}${l.ok ? '' : ` : ${l.error}`}`) }))) : '');
  }


  claudar.on('rows', (value) => { sessionRows = value; });
  claudar.on('fired', (entry) => {
    claudar.toast(entry.capped ? `Automatisme « ${entry.name} » coupé : 10 déclenchements en une heure` : entry.ok ? `Automatisme « ${entry.name} » déclenché` : `Automatisme « ${entry.name} » en échec : ${entry.error}`);
    automationsCache = null;
    claudar.rerender();
  });
  return { render: automationsPanel };
}
