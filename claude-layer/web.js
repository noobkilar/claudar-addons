import { buildText, lagOf, lineOf, nameOf, panelOf, plainLine } from './web/lib.js';

const FRESH_MS = 30_000;
const LOG_EVERY_MS = 1_500;
const LOG_LINES = 400;

export default function register(claudar) {
  const { el, ui } = claudar;
  let status = null;
  let hasFailed = false;
  let askedAt = 0;
  let pending = null;
  let isChecking = false;
  let isLogOpen = false;
  let logTimer = null;
  let logPending = null;
  let logNext = 0;
  let logLines = [];
  const logBox = el('pre', { class: 'lu-log' }, '…');

  function load(ask = () => claudar.api.get('/status')) {
    askedAt = Date.now();
    pending ??= ask()
      .then((res) => { hasFailed = !res.ok; if (res.ok) status = res.data; })
      .catch(() => { hasFailed = true; })
      .finally(() => { pending = null; claudar.rerender(); });
    return pending;
  }
  const refresh = () => { if (Date.now() - askedAt > FRESH_MS) load(); };

  async function readLog() {
    const res = await claudar.api.get(`/log?after=${logNext}`).catch(() => null);
    if (!res?.ok) return;
    if (res.data.next < logNext) logLines = [];
    logLines = [...logLines, ...res.data.lines].slice(-LOG_LINES);
    logNext = res.data.next;
    logBox.textContent = logLines.map(plainLine).join('\n') || '…';
    logBox.scrollTop = logBox.scrollHeight;
  }

  // One read at a time: two of them would each add the same lines.
  async function pullLog() {
    clearTimeout(logTimer);
    logPending ??= readLog().finally(() => { logPending = null; });
    await logPending;
    clearTimeout(logTimer);
    if (isLogOpen && status?.run.state === 'running') logTimer = setTimeout(pullLog, LOG_EVERY_MS);
  }

  claudar.on('status', () => { load().then(() => { if (isLogOpen) pullLog(); }); });
  claudar.on('session', () => claudar.rerender());

  async function run(sessionId) {
    const res = await claudar.api.post('/run', { sessionId }).catch(() => null);
    if (!res?.ok) return claudar.toast('La mise à jour n’a pas pu démarrer.');
    await logPending;
    logNext = 0;
    logLines = [];
    logBox.textContent = '…';
    isLogOpen = true;
    await pending;
    await load();
    return pullLog();
  }

  async function openScript(sessionId) {
    const res = await claudar.api.get(`/script?sessionId=${encodeURIComponent(sessionId)}`).catch(() => null);
    if (!res?.ok) return claudar.toast('Aucune mise à jour à montrer.');
    const { command, cwd, path, text } = res.data;
    return claudar.openReader('Ce que « Mettre à jour » lance', el('div', { style: 'padding:16px 24px;height:100%;overflow:auto;box-sizing:border-box' },
      el('p', {}, el('code', {}, command.join(' '))),
      el('p', { class: 'muted' }, 'Dossier : ', el('code', {}, cwd)),
      path ? el('p', { class: 'muted' }, 'Script : ', el('code', {}, path)) : '',
      text ? el('pre', { style: 'white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px' }, text) : ''));
  }

  function toggleLog() {
    isLogOpen = !isLogOpen;
    if (isLogOpen) pullLog(); else clearTimeout(logTimer);
    claudar.rerender();
  }

  const BUTTONS = {
    log: () => ui.button(isLogOpen ? 'Masquer le journal' : 'Journal', { size: 'sm', 'aria-expanded': String(isLogOpen), onclick: toggleLog }),
    script: (id) => ui.button('Voir le script', { size: 'sm', title: 'Voir ce que « Mettre à jour » lance', onclick: () => openScript(id) }),
    run: (id, isDisabled) => ui.button('Mettre à jour', { size: 'sm', tone: 'primary', disabled: isDisabled || null, title: isDisabled ? 'Une autre mise à jour est en cours' : '', onclick: () => run(id) }),
    retry: (id) => ui.button('Réessayer', { size: 'sm', tone: 'primary', onclick: () => run(id) }),
  };

  async function check() {
    isChecking = true;
    claudar.rerender();
    await pending;
    await load(() => claudar.api.post('/check', {}));
    isChecking = false;
    claudar.rerender();
  }

  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); claudar.toast('Commande copiée.'); } catch { claudar.toast('La copie a été refusée par le navigateur.'); }
  };

  function layerItem(layer) {
    const lag = lagOf(layer);
    const facts = [buildText(layer), layer.fetchedAt && `vu sur le serveur git ${claudar.relativeTime(layer.fetchedAt)}`].filter(Boolean);
    return el('li', { title: layer.root ?? '', style: 'flex-wrap:wrap' },
      el('span', { class: 'item-name' }, nameOf(layer)),
      ...facts.map((fact) => el('span', { class: 'muted', style: 'font-size:12px' }, fact)),
      ui.chip(lag.text, { tone: lag.tone, title: lag.title }),
      layer.catchUp ? el('span', { style: 'flex-basis:100%;display:flex;align-items:center;gap:8px' }, el('code', { style: 'overflow-wrap:anywhere' }, layer.catchUp), ui.button('Copier', { size: 'sm', title: 'À lancer dans le projet', onclick: () => copy(layer.catchUp) })) : '');
  }

  const group = (title, items) => (items.length ? el('section', { class: 'group' }, el('h4', { class: 'group-head' }, title, el('span', { class: 'count' }, String(items.length))), el('ul', { class: 'tidy-list' }, ...items)) : '');
  const shell = (...content) => el('section', { class: 'addon addon-claude-layer', 'data-addon': 'claude-layer' }, ...content);

  return {
    coversNotice: (text) => (status?.notices ?? []).some((fragment) => text.includes(fragment)),
    sessionLine() {
      refresh();
      const sessionId = claudar.session()?.id;
      const line = lineOf({ status, sessionId });
      return {
        chips: line.chips,
        actions: line.buttons.map((name) => BUTTONS[name](sessionId, line.isRunDisabled)),
        below: isLogOpen && line.buttons.includes('log') ? logBox : null,
        holdsRelaunch: line.holdsRelaunch,
      };
    },
    render() {
      refresh();
      if (!status) return shell(hasFailed ? el('p', { class: 'muted' }, 'Pas de réponse : redémarre Claudar pour charger le module serveur.') : claudar.skeleton({ kind: 'rows' }));
      const session = claudar.session();
      const { own, others, stale, errors } = panelOf({ status, sessionId: session?.id });
      return shell(
        el('div', { style: 'display:flex;justify-content:flex-end;padding-bottom:8px' }, ui.button(isChecking ? 'Vérification…' : 'Vérifier', { size: 'sm', disabled: isChecking || null, title: 'Interroger le serveur git de chaque projet suivi, sans rien changer à tes fichiers', onclick: check })),
        ...errors.map((error) => ui.card([el('strong', {}, 'La commande de ton équipe n’a pas répondu'), el('p', {}, error)], { tone: 'alert' })),
        status.canRun ? '' : el('p', { class: 'muted' }, 'Ce Claudar est trop ancien pour la ligne du bas de la session et « Mettre à jour » : mets-le à jour.'),
        own.length ? group('Cette session', own.map(layerItem)) : ui.empty(session ? 'Aucune couche Claude dans le projet de cette session.' : 'Aucune session sélectionnée.'),
        group('Autres couches suivies', others.map(layerItem)),
        group('Sessions ouvertes avant un changement', stale.map(({ id, title, reason }) => el('li', {}, ui.button(title, { size: 'sm', title: 'Ouvrir cette session', onclick: () => claudar.show(id) }), el('span', { class: 'muted' }, reason)))));
    },
  };
}
