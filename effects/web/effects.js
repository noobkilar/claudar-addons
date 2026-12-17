import { el, toast, skeleton, isOn, relativeTime, translateAll, slackMrkdwn, webProfile, slackAppLink, markdown, createForges, signOf, uiLocale, readerShell, recallUi, rememberUi, explainCall, setBadge, api, currentViewId, ui } from './core.js';
import { groupByObject, filterByCategory, sectionsByCategory, forgeWordsOf, isInEffectGroup, worktreeTitle, hiddenKeysOf, shownActions, withoutEarlierDrafts, EFFECT_GROUPS, needsTranslation, ruleNotice, ruleDestination, unseenOf } from './effectsgroup.js';
import { TOPS, groupTitleOf } from './groups.js';
import { repoHooksBlock } from './repohooks.js';

// What the selected session did outside itself, read from its transcript by the server. Live: a
// new tool call in the session refetches it, and MR states are reread every minute while shown.
const EFFECTS_STALE_MS = 60_000;
const EFFECTS_SETTLE_MS = 1_200;
// One cache per view: a session (its id) or a subagent shown as the main view (`<session>:<agent>`).
const effectViews = new Map();
const effectsViewOf = (viewId) => {
  if (!effectViews.has(viewId)) effectViews.set(viewId, { at: 0, list: null, observed: [], latest: new Set(), payload: null, loading: false, drafts: new Map(), timer: null });
  return effectViews.get(viewId);
};
const splitView = (viewId) => { const [sessionId, agentId] = String(viewId).split(':'); return { sessionId, agentId: agentId ?? null }; };

const mrForgeOf = (e) => e.forge ?? (e.ref?.forge === 'github' ? 'github' : 'gitlab');
const TRACKER_NAME = { jira: 'Jira', github: 'GitHub', clickup: 'ClickUp' };
const kindLabelOf = (e) => {
  if (e.kind === 'mr') return forgeWordsOf(mrForgeOf(e)).name;
  return e.kind === 'ticket_draft' ? TRACKER_NAME[e.ref?.tracker] : EFFECT_KIND_LABEL[e.kind];
};

// An effect stays « nouveau » until its card has been on screen: half of it, or a screenful of a tall
// one, for SEEN_DWELL_MS while the page is in front. A view opened for the first time shows nothing as
// new: its whole past would light up.
const SEEN_KEY = 'effectsSeen';
const SEEN_PER_VIEW = 500;
const SEEN_VIEWS = 40;
const SEEN_DWELL_MS = 1200;
function saveSeen(viewId, ids) {
  const kept = Object.entries(recallUi(SEEN_KEY, {})).filter(([k]) => k !== viewId).slice(-(SEEN_VIEWS - 1));
  rememberUi(SEEN_KEY, Object.fromEntries([...kept, [viewId, [...new Set(ids)].slice(0, SEEN_PER_VIEW)]]));
}
function unseenIdsOf(viewId, list) {
  const seenIds = recallUi(SEEN_KEY, {})[viewId];
  if (!seenIds) { saveSeen(viewId, list.map((e) => e.id).filter(Boolean)); return new Set(); }
  return unseenOf(list, seenIds, SEEN_PER_VIEW);
}

const dwellTimers = new Map();
const justSeen = new Map();
let seenFlush = null;
function noteSeen(card) {
  const { view, fxId } = card.dataset;
  if (!justSeen.has(view)) justSeen.set(view, new Set());
  justSeen.get(view).add(fxId);
  clearTimeout(seenFlush);
  seenFlush = setTimeout(() => {
    for (const [viewId, ids] of justSeen) {
      saveSeen(viewId, [...ids, ...(recallUi(SEEN_KEY, {})[viewId] ?? [])]);
      for (const id of ids) for (const c of document.querySelectorAll('.fx-card.is-new')) if (c.dataset.view === viewId && c.dataset.fxId === id) markSeenInPlace(c);
    }
    justSeen.clear();
    updateEffectsBadge();
  }, 200);
}
// Seen changes the card where it stands: repainting the list would move what the developer is reading.
function markSeenInPlace(card) {
  seenObserver?.unobserve(card);
  card.classList.remove('is-new');
  card.querySelector('.fx-new')?.remove();
  const tag = card.closest('.fx-group')?.querySelector('.stats-h .fx-nav-new');
  if (!tag) return;
  const left = Number(tag.textContent.slice(1)) - 1;
  if (left) tag.textContent = `+${left}`; else tag.remove();
}
// The selected session's unseen effects, on the Effets icon wherever it sits.
function updateEffectsBadge() {
  const viewId = currentViewId();
  const view = viewId ? effectViews.get(viewId) : null;
  setBadge(view?.list ? unseenIdsOf(viewId, shownActions(listedOf(view), hiddenOf(view))).size : 0);
}
const seenObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const card = entry.target;
    clearTimeout(dwellTimers.get(card));
    dwellTimers.delete(card);
    if (!card.isConnected) { seenObserver.unobserve(card); continue; }
    const viewportHeight = entry.rootBounds?.height ?? window.innerHeight;
    const isOnScreen = entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= viewportHeight * 0.5);
    if (isOnScreen) dwellTimers.set(card, setTimeout(() => {
      dwellTimers.delete(card);
      if (card.isConnected && !document.hidden) noteSeen(card);
    }, SEEN_DWELL_MS));
  }
}, { threshold: [0, 0.25, 0.5, 0.75, 1] }) : null;
// A card left on screen while the page was in the background is measured again when it comes back.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !seenObserver) return;
  for (const card of document.querySelectorAll('.fx-card.is-new')) { seenObserver.unobserve(card); seenObserver.observe(card); }
});
const EFFECT_KIND_LABEL = { jira_draft: 'Jira', slack_local: 'Slack', gmail_local: 'Gmail', slack_draft: 'Slack', slack_message: 'Slack', gmail_draft: 'Gmail', gmail_sent: 'Gmail', jira: 'Jira', artifact: 'Artefact', worktree: 'Worktree', machine: 'Poste', other: 'Autre', session: 'Session', outside: 'Fichier', project: 'Projet', unknown: 'Commande' };
const EFFECT_STATE_LABEL = { pending: 'en cours', failed: 'échec' };
const STATUS_LABEL = { ...EFFECT_STATE_LABEL, done: 'fait' };
const DRAFT_REFUSALS = { unchanged: 'le texte n’a pas changé', empty: 'le texte est vide', not_live: 'la session n’est pas ouverte dans herdr', already_sending: 'l’envoi est déjà demandé à la session', not_latest: 'le brouillon a changé depuis, relis la nouvelle version', unsure_session: 'la session qui a écrit ce brouillon n’est pas certaine', unknown_effect: 'ce brouillon n’est plus dans le transcript', draft_gone: 'le fichier du brouillon n’existe plus', no_title: 'le titre manque (première ligne « # Titre »)' };
const EFFECT_MR_STATE = { opened: 'ouverte', merged: 'fusionnée', closed: 'fermée', locked: 'verrouillée' };

export const isEditingEffects = (node) => node.contains(document.activeElement) && document.activeElement.matches('textarea, input:not([type=checkbox]):not([type=radio])');

function paintEffects(viewId) {
  for (const node of document.querySelectorAll('[data-addon=effects]')) {
    if (node.dataset.view !== viewId) continue;
    // A draft being edited is never pulled from under the caret: it repaints once focus leaves.
    if (isEditingEffects(node)) { node.addEventListener('focusout', () => setTimeout(() => paintEffects(viewId), 0), { once: true }); continue; }
    const scroller = node.closest('.dock-body, .float-body');
    const top = scroller?.scrollTop;
    for (const old of node.querySelectorAll('.fx-card.is-new')) { seenObserver?.unobserve(old); clearTimeout(dwellTimers.get(old)); dwellTimers.delete(old); }
    const next = effectsNode(viewId);
    keepCardHeights(node, next);
    const read = top > 0 ? firstCardRead(node, scroller) : null;
    node.replaceWith(next);
    if (scroller) scroller.scrollTop = top;
    // A new action on top pushes the card being read down: follow it.
    const again = read && next.querySelector(`.fx-card[data-effect="${CSS.escape(read.id)}"]`);
    if (again) scroller.scrollTop += again.getBoundingClientRect().top - read.top;
  }
}

function firstCardRead(node, scroller) {
  if (!scroller) return null;
  const { top } = scroller.getBoundingClientRect();
  const card = [...node.querySelectorAll('.fx-card')].find((c) => c.getBoundingClientRect().bottom > top);
  return card ? { id: card.dataset.effect, top: card.getBoundingClientRect().top } : null;
}

// A card drawn again has no remembered size: without this the list moves under the reader.
function keepCardHeights(from, to) {
  const heights = new Map([...from.querySelectorAll('.fx-card')].map((c) => {
    const { paddingTop, paddingBottom } = getComputedStyle(c);
    return [c.dataset.effect, c.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)];
  }));
  for (const card of to.querySelectorAll('.fx-card')) {
    if (heights.get(card.dataset.effect) > 0) card.style.containIntrinsicBlockSize = `auto ${heights.get(card.dataset.effect)}px`;
  }
}

async function loadEffects(viewId) {
  const view = effectsViewOf(viewId);
  view.loading = true;
  const isFirst = !view.list;
  try {
    const { sessionId, agentId } = splitView(viewId);
    const res = await api.effects(sessionId, agentId);
    if (!res.ok) throw new Error(res.data?.code ?? `HTTP ${res.status}`);
    const list = res.data?.actions ?? [];
    const isSame = JSON.stringify(res.data) === JSON.stringify(view.payload);
    view.payload = res.data;
    view.list = list;
    view.observed = res.data?.observed ?? [];
    view.latest = new Set(res.data?.latestDraftIds ?? []);
    view.at = Date.now();
    view.hasFailed = false;
    refreshOpenPreview(viewId);
    if (isSame) return;
  } catch (e) {
    if (isFirst) {
      view.list = [];
      // A closed session is not followed: nothing to list, and nothing went wrong.
      view.hasFailed = e.message !== 'unknown_session';
      if (view.hasFailed) toast(`Effets illisibles : ${e.message}`);
    } else return;
  } finally {
    view.loading = false;
  }
  paintEffects(viewId);
  updateEffectsBadge();
}

function ensureLoaded(viewId) {
  const view = effectsViewOf(viewId);
  if (!isOn()) return view;
  if (!view.loading && (!view.list || Date.now() - view.at > EFFECTS_STALE_MS)) loadEffects(viewId);
  return view;
}

// Called when the session (or the subagent shown) gets new entries: refetch once they settle.
export function effectsMayHaveChanged(viewId = currentViewId()) {
  if (!isOn()) return;
  const isCurrent = viewId === currentViewId();
  if (!viewId || (!effectViews.has(viewId) && !isCurrent)) return;
  const view = effectsViewOf(viewId);
  clearTimeout(view.timer);
  // The selected session is read even with Effets out of sight: its icon counts what is new.
  view.timer = setTimeout(() => { if (isCurrent || document.querySelector(`[data-addon=effects][data-view="${viewId}"]`)) loadEffects(viewId); }, EFFECTS_SETTLE_MS);
}
export function watchEffects() {
  setInterval(() => {
    for (const node of document.querySelectorAll('[data-addon=effects][data-view]')) if (node.dataset.view) ensureLoaded(node.dataset.view);
  }, 15_000);
  setInterval(() => {
    if (document.hidden) return;
    const viewId = currentViewId();
    if (viewId) ensureLoaded(viewId);
    updateEffectsBadge();
  }, 2_000);
}

const when = (iso) => el('time', { datetime: iso ?? '' }, iso ? relativeTime(iso) : '');
const stateChip = (state) => (EFFECT_STATE_LABEL[state] ? ui.chip(EFFECT_STATE_LABEL[state], { tone: state === 'failed' ? 'danger' : 'neutral', class: `fx-${state}` }) : '');
// The card's status: where the action stands, plus the mark of one that cannot be taken back.
const statusOf = (e) => (e.isCancelled ? 'mis de côté' : STATUS_LABEL[e.state] ?? STATUS_LABEL.done);
const statusChip = (e) => el('span', { class: 'fx-status' },
  ui.chip(statusOf(e), { tone: e.state === 'failed' ? 'danger' : 'neutral', class: `fx-${e.state ?? 'done'}` }),
  e.isDanger ? ui.chip('irréversible', { tone: 'danger', class: 'fx-danger' }) : '');
const fxOpenUrl = (url) => window.open(url, '_blank', 'noopener');
const fxLinkButton = (label, url, isPrimary = false) => (url ? ui.button(label, { tone: isPrimary ? 'primary' : 'plain', 'data-url': url, onclick: () => fxOpenUrl(url) }) : '');
const fxCopyButton = (label, text) => ui.button(label, { onclick: async () => { try { await navigator.clipboard.writeText(text); toast('Copié.'); } catch { toast('Copie refusée par le navigateur.'); } } });
const fxActions = (...buttons) => (buttons.some(Boolean) ? el('div', { class: 'fx-actions' }, ...buttons) : '');

// The draft's three actions are icons side by side, each named by its tooltip.
const FX_ICON_PATHS = {
  send: 'M4 12 20 4l-6 16-3-7-7-1ZM11 13l9-9',
  update: 'M5 4h11l3 3v13H5ZM8 4v5h7V4M8 20v-6h8v6',
  cancel: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  edit: 'M4 20l1-4L16 5l3 3L8 19l-4 1ZM14 7l3 3',
  group: 'M12 3 3 8l9 5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',
};
function fxIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16'); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('d', FX_ICON_PATHS[name]);
  svg.append(path);
  return svg;
}
const fxIconButton = (name, title, onclick) => ui.iconButton(fxIcon(name), { label: title.split(' : ')[0], tone: name === 'send' ? 'primary' : name === 'cancel' ? 'danger' : 'plain', title, class: `fx-draft-act fx-draft-${name}`, onclick });

// Two clicks, no browser dialog: the first arms it for a few seconds, the second cancels.
const CANCEL_TITLES = { jira_draft: 'Efface le brouillon local, rien n’est publié', ticket_draft: 'Efface le brouillon local, rien n’est publié', slack_local: 'Efface le brouillon de Claudar, rien n’est envoyé', gmail_local: 'Efface le brouillon de Claudar, rien n’est envoyé', gmail_draft: 'La session supprime le brouillon Gmail, rien n’est envoyé', slack_draft: 'Claudar le met de côté ; le connecteur Slack ne peut pas le supprimer, il reste dans Slack' };
function cancelButton(e, cancel) {
  let armed = null;
  const idleTitle = `Annuler l’envoi : ${CANCEL_TITLES[e.kind] ?? 'deux clics pour confirmer'}`;
  const setTip = (text) => { button.dataset.hint = text; button.setAttribute('aria-label', text.split(' : ')[0]); };
  const button = fxIconButton('cancel', idleTitle, () => {
    if (armed) { clearTimeout(armed); armed = null; cancel(); return; }
    setTip('Confirmer l’annulation : clique encore pour annuler');
    button.classList.add('is-armed');
    armed = setTimeout(() => { armed = null; setTip(idleTitle); button.classList.remove('is-armed'); }, 4000);
  });
  return button;
}

// An HTML email is shown as it will be read: in a frame with no script, its styles kept apart from
// Claudar's, on white like a mail client. Same-origin only so the card can size it to its body.
const MAIL_PREVIEW_MAX_PX = 420;
const mailDocument = (html) => `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:12px;font:14px/1.5 Arial,Helvetica,sans-serif;color:#202124;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;
function mailPreview(html) {
  const frame = el('iframe', { class: 'fx-mail', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer', title: 'Aperçu du courriel' });
  frame.addEventListener('load', () => {
    const height = frame.contentDocument?.documentElement?.scrollHeight;
    if (height) frame.style.height = `${Math.min(MAIL_PREVIEW_MAX_PX, height + 2)}px`;
  });
  frame.srcdoc = mailDocument(html);
  return frame;
}
const isHtmlMail = (e) => ['gmail_local', 'gmail_draft', 'gmail_sent'].includes(e.kind) && e.ref?.isHtml;
const isSlack = (e) => ['slack_local', 'slack_draft', 'slack_message'].includes(e.kind);

const isDraftKind = (kind) => ['slack_draft', 'gmail_draft', 'jira_draft', 'ticket_draft', 'slack_local', 'gmail_local'].includes(kind);
// A draft made through the Slack or Gmail connector lives over there: Claudar only puts it aside.
const isConnectorDraft = (e) => e.kind === 'slack_draft' || e.kind === 'gmail_draft';
// Only the latest version of a draft still open carries the gestures: the server says which.
const isLatestDraft = (e, viewId) => effectsViewOf(viewId).latest?.has(e.id) && !e.isCancelled;
// « Regrouper » keeps every version in an object's history; the flat list keeps the latest of an open draft.
const listedOf = (view) => (recallUi(GROUPED_KEY, false) ? view.list : withoutEarlierDrafts(view.list, view.latest, (e) => isDraftKind(e.kind)));
const draftTextOf = (e, viewId) => effectsViewOf(viewId).drafts.get(e.id) ?? e.text ?? '';

// Send, update and cancel act on the text as edited, in the card or in the preview.
export function draftButtons(e, viewId, { onDone, onEdit } = {}) {
  const view = effectsViewOf(viewId);
  const send = (action) => async () => {
    const res = await api.effectDraft({ sessionId: splitView(viewId).sessionId, effectId: e.id, action, text: draftTextOf(e, viewId) }).catch((err) => ({ ok: false, data: { message: err.message } }));
    if (!res.ok) { toast(`Pas envoyé : ${DRAFT_REFUSALS[res.data?.code] ?? res.data?.message ?? res.data?.code ?? res.status}`); return; }
    view.drafts.delete(e.id);
    onDone?.();
    if (res.data?.isCancelled) { toast(e.kind === 'slack_draft' ? 'Annulé : le brouillon reste dans Slack, supprime-le là-bas si tu veux.' : 'Brouillon effacé.'); loadEffects(viewId); return; }
    if (res.data?.isLocal) { toast('Brouillon mis à jour.'); loadEffects(viewId); return; }
    if (res.data?.reason === 'terminal_draft') { toast('Demande transmise à la session : le message partira quand le brouillon du terminal sera envoyé ou effacé.'); return; }
    toast(res.data?.held ? 'Demande transmise à la session : le message partira à la fin de son tour.' : 'Demande transmise à la session : elle envoie le message.');
  };
  const sendThenReload = async () => { await send('send')(); loadEffects(viewId); };
  if (isConnectorDraft(e)) return [cancelButton(e, send('cancel'))];
  const isTicket = e.kind === 'jira_draft' || e.kind === 'ticket_draft';
  const publishTitle = e.ref?.isNew
    ? 'Publier : la session crée ce ticket, puis efface le brouillon'
    : 'Publier : la session publie ce texte en commentaire sur le ticket, puis efface le brouillon';
  const sendButton = isTicket
    ? fxIconButton('send', publishTitle, sendThenReload)
    : fxIconButton('send', 'Envoyer : la session envoie ce texte, tel quel, au même destinataire', sendThenReload);
  return [
    ...(e.isSending || e.isUnsure ? [] : [sendButton]),
    onEdit ? fxIconButton('edit', 'Modifier le texte', onEdit) : fxIconButton('update', isTicket ? 'Mettre à jour le brouillon : réécrit le brouillon local, rien n’est publié' : 'Mettre à jour le brouillon : réécrit le brouillon de Claudar, rien ne part tant que tu n’envoies pas', send('update')),
    cancelButton(e, send('cancel')),
  ];
}

const ticketHtml = (text) => markdown(text).replace(/<li>\[ \] /g, '<li>☐ ').replace(/<li>\[[xX]\] /g, '<li>☑ ');

// The message as its recipient sees it, sized to its content in the preview.
function fullMessage(e, text) {
  if (isHtmlMail(e)) {
    const frame = mailPreview(text);
    return { node: el('div', { class: 'fx-stage fx-stage-mail' }, frame), refresh: (t) => { frame.srcdoc = mailDocument(t); } };
  }
  const render = isSlack(e) ? slackMrkdwn : e.kind === 'ticket_draft' ? ticketHtml : null;
  const body = render
    ? el('div', { class: `fx-full-text ${isSlack(e) ? 'fx-slack' : 'md'}`, html: render(text) })
    : el('div', { class: 'fx-full-text fx-plain' }, text);
  return { node: el('div', { class: 'fx-stage' }, el('article', { class: 'fx-sheet' }, body)), refresh: (t) => { if (render) body.innerHTML = render(t); else body.textContent = t; } };
}

const READER_GLYPH = { slack_draft: '💬', slack_local: '💬', slack_message: '💬', gmail_draft: '✉️', gmail_local: '✉️', gmail_sent: '✉️', jira_draft: '🎫', ticket_draft: '🎫', jira: '🎫', mr: '🔀', worktree: '🌿', artifact: '🖼', machine: '🖥', other: '⚙' };
const fxPortUrl = (port) => `http://localhost:${port}/`;

const fxPill = (text, tone = '') => el('span', { class: `fx-wt-state ${tone}` }, text);

// The branch: uncommitted files, pushed or not, its distance to origin/main.
function branchPills(git) {
  if (!git) return [fxPill('état git illisible', 'is-off')];
  const pills = [git.dirty ? fxPill(`${git.dirty} fichier${git.dirty > 1 ? 's' : ''} non commité${git.dirty > 1 ? 's' : ''}`, 'is-stale') : fxPill('propre', 'is-on')];
  if (!git.upstream) pills.push(fxPill('pas poussée', 'is-stale'));
  else if (git.ahead || git.behind) pills.push(fxPill(`${git.ahead ? `${git.ahead} à pousser` : ''}${git.ahead && git.behind ? ', ' : ''}${git.behind ? `${git.behind} à tirer` : ''}`, 'is-stale'));
  else pills.push(fxPill('poussée', 'is-on'));
  if (git.mainBehind != null) pills.push(fxPill(`main : +${git.mainAhead} −${git.mainBehind}`, git.mainBehind > 50 ? 'is-stale' : ''));
  return pills;
}

const fxForgeUrl = (ref) => (ref?.project && ref.iid ? createForges(webProfile()).webLink(ref) : null);

// `forge` is the repository's: a branch on another forge has no line to show.
function mrLine(mr, forge) {
  if (!mr) return forge ? el('div', { class: 'fx-wt-mr muted' }, forgeWordsOf(forge).noneForBranch) : '';
  const url = mr.link ?? fxForgeUrl({ ...mr, forge: mr.forge ?? forge });
  return el('div', { class: `fx-wt-mr${url ? ' is-link' : ''}`, title: url, onclick: url ? () => fxOpenUrl(url) : null },
    el('span', { class: 'fx-ref' }, `${signOf(mr.forge ?? forge)}${mr.iid}`),
    el('span', { class: `fx-mr-state fx-mr-${mr.state}` }, EFFECT_MR_STATE[mr.state] ?? mr.state ?? '?'),
    mr.isDraft ? el('span', { class: 'muted' }, ' · draft') : '',
    mr.pipeline ? el('span', { class: 'muted' }, ` · pipeline ${mr.pipeline}`) : '',
    mr.title ? el('span', { class: 'fx-wt-mr-title' }, mr.title) : '');
}

function worktreeBlock(live) {
  const rows = (live.worktrees ?? []).map((w) => el('div', { class: 'fx-wt' },
    el('div', { class: 'fx-wt-line' },
      el('span', { class: 'fx-wt-name' }, w.name),
      el('span', { class: `fx-wt-state ${w.isPresent ? (w.isPrunable ? 'is-stale' : 'is-on') : 'is-off'}` }, w.isPresent ? (w.isPrunable ? 'orphelin' : 'présent') : 'supprimé')),
    w.branch ? el('div', { class: 'fx-wt-branch' }, w.branch) : '',
    w.isPresent ? el('div', { class: 'fx-ports' }, ...branchPills(w.git)) : '',
    w.isPresent ? mrLine(w.mr, w.git?.forge) : ''));
  const slot = live.slot;
  const slotBlock = slot ? el('div', { class: 'fx-slot' },
    el('div', { class: 'fx-wt-line' }, el('span', { class: 'fx-wt-name' }, `Slot ${slot.index}`),
      el('span', { class: `fx-wt-state ${slot.running ? 'is-on' : 'is-off'}` }, `${slot.running}/${slot.total} conteneurs`)),
    el('div', { class: 'fx-ports' }, ...Object.entries(slot.ports).map(([name, port]) => fxLinkButton(`Ouvrir ${name}`, fxPortUrl(port))))) : '';
  return rows.length || slot ? el('div', { class: 'fx-wts' }, ...rows, slotBlock) : ui.empty('Aucun worktree trouvé sur le poste.');
}

// The ticket's status as the session last saw it: Claudar reads no Jira itself.
const fxJiraStatus = (status) => (status ? el('span', { class: `fx-jira-status is-${status.category ?? 'none'}` }, status.name) : el('span', { class: 'muted' }, 'statut pas vu par la session'));

// The state no action of the session carries, read when the preview opens.
function liveBlock(e, viewId) {
  if (!/^(mr|jira|worktree):/.test(e.object ?? '')) return '';
  const box = el('div', { class: 'fx-live' }, el('span', { class: 'muted' }, 'Lecture de l’état actuel…'));
  api.effectsLive(splitView(viewId).sessionId, e.object).then((res) => {
    if (!res.ok) throw new Error('unreadable');
    const live = res.data ?? {};
    if (e.object.startsWith('mr:')) box.replaceChildren(live.mr ? mrLine({ ...live.mr, ...e.ref, link: e.link }, mrForgeOf(e)) : el('p', { class: 'muted' }, forgeWordsOf(mrForgeOf(e)).unreadable));
    else if (e.object.startsWith('jira:')) box.replaceChildren(live.jira ? fxJiraStatus(live.jira) : el('span', { class: 'muted' }, 'statut inconnu'));
    else box.replaceChildren(worktreeBlock(live));
  }).catch(() => box.replaceChildren(el('p', { class: 'muted' }, 'état actuel illisible')));
  return box;
}

// Where the object lives outside Claudar. Slack opens its desktop app, or nothing.
function outsideLinkOf(e) {
  if (isSlack(e)) {
    const ts = /\/p(\d{10})(\d{6})\b/.exec(String(e.link ?? ''));
    return slackAppLink({ teamId: webProfile().slackTeamId, channelId: e.toId ?? e.ref?.channelId, ts: ts ? `${ts[1]}.${ts[2]}` : e.ref?.threadTs ?? null });
  }
  if (e.kind === 'mr') return e.link ?? fxForgeUrl(e.ref);
  return ['jira', 'jira_draft', 'ticket_draft', 'gmail_draft', 'gmail_sent', 'artifact', 'other'].includes(e.kind) ? e.link : null;
}
const outsideNameOf = (e) => (e.kind === 'mr' || e.kind === 'ticket_draft' ? kindLabelOf(e) : OUTSIDE_NAME[e.kind]);
const OUTSIDE_NAME = { slack_local: 'Slack', slack_draft: 'Slack', slack_message: 'Slack', gmail_draft: 'Gmail', gmail_sent: 'Gmail', jira: 'Jira', jira_draft: 'Jira', artifact: 'claude.ai', other: 'le service' };

let openedPreview = null;

// A rewrite while the preview is open: it moves to the new version, and keeps the text being edited.
function refreshOpenPreview(viewId) {
  const open = openedPreview;
  if (!open || open.viewId !== viewId || !document.getElementById('reader-dialog')?.open) return;
  const view = effectsViewOf(viewId);
  const latest = view.list.find((a) => a.object === open.object && view.latest.has(a.id));
  if (!latest || latest.id === open.id) return;
  if (view.drafts.has(open.id)) { view.drafts.set(latest.id, view.drafts.get(open.id)); view.drafts.delete(open.id); }
  openPreview(latest, viewId, { isEditing: open.isEditing });
}

// The preview: what the action did, sized to its content, with the card's own gestures.
function openPreview(e, viewId, { isEditing = false } = {}) {
  openedPreview = { viewId, id: e.id, object: e.object, isEditing };
  const isOpen = isDraftKind(e.kind) && !isConnectorDraft(e) && isLatestDraft(e, viewId);
  const text = draftTextOf(e, viewId);
  const body = readerShell({
    glyph: READER_GLYPH[e.kind] ?? '•',
    title: cardTitle(e) || kindLabelOf(e),
    chips: [`${kindLabelOf(e) ?? e.kind} · ${e.verb ?? ''}`, e.category, statusOf(e), e.isDanger ? 'irréversible' : null].filter(Boolean),
    onClose: () => { openedPreview = null; paintEffects(viewId); },
    isFit: true,
  });
  const close = () => document.getElementById('reader-dialog')?.close();
  const outside = outsideLinkOf(e);
  const bar = fxActions(...(isLatestDraft(e, viewId) ? draftButtons(e, viewId, { onDone: close }) : []), e.kind === 'machine' ? fxCopyButton('Copier la commande', e.command) : '', fxLinkButton(`Ouvrir dans ${outsideNameOf(e) ?? 'son application'}`, outside, true));
  if (e.text && isOpen) {
    const message = fullMessage(e, text);
    const area = el('textarea', { class: 'fx-text-edit fx-reader-source', spellcheck: 'true' });
    area.value = text;
    let pending = null;
    area.addEventListener('input', () => {
      effectsViewOf(viewId).drafts.set(e.id, area.value);
      clearTimeout(pending);
      pending = setTimeout(() => message.refresh(area.value), isHtmlMail(e) ? 300 : 0);
    });
    area.hidden = true;
    // One view at a time: the rendered message, or its source once asked for.
    const edit = ui.iconButton(fxIcon('edit'), { label: 'Modifier le texte', title: 'Modifier le texte', class: 'fx-draft-act fx-draft-edit', 'aria-pressed': 'false', onclick: () => showSource(area.hidden) });
    const showSource = (isShown) => {
      area.hidden = !isShown;
      openedPreview.isEditing = isShown;
      message.node.hidden = isShown;
      edit.setAttribute('aria-pressed', String(isShown));
      if (isShown) area.focus();
    };
    body.replaceChildren(el('div', { class: 'fx-preview' }, el('div', { class: 'reader-grid fx-reader' }, message.node, area, el('footer', { class: 'fx-preview-foot' }, edit, bar)), previewDetails(e, viewId), previewRules(e, viewId, close)));
    if (isEditing) showSource(true);
    return;
  }
  const shown = e.text ? e : withEarlierText(e, viewId);
  body.replaceChildren(el('div', { class: 'fx-preview' }, previewBlock(shown), previewDetails(e, viewId), previewRules(e, viewId, close), bar ? el('footer', { class: 'fx-preview-foot' }, bar) : ''));
}

// A deleted draft carries no text: the preview shows what its last write said.
function withEarlierText(e, viewId) {
  const earlier = (effectsViewOf(viewId).list ?? []).find((a) => a.object === e.object && a.text);
  return earlier ? { ...e, text: earlier.text, ref: earlier.ref ?? e.ref } : e;
}

const previewBlock = (e) => {
  const content = previewContent(e, e.text ?? '');
  return content ? previewSection('Contenu', content) : '';
};

// What the action carried, as it reads: a message on its sheet, a comment in paragraphs, a command as code.
function previewContent(e, text) {
  if (e.text && (isDraftKind(e.kind) || ['slack_message', 'gmail_sent'].includes(e.kind))) return fullMessage(e, text).node;
  if (e.kind === 'jira' && e.text) return e.ref?.isHtml
    ? el('article', { class: 'fx-sheet fx-full-text' }, ...paragraphsOf(e.text, true).map((p) => el('p', {}, p)))
    : el('article', { class: 'fx-sheet fx-full-text md', html: markdown(e.text) });
  if (e.kind === 'jira' && e.action?.detail) return el('p', { class: 'fx-preview-lead' }, e.action.detail);
  if (e.command) return el('div', {}, el('pre', { class: 'fx-pre fx-preview-code' }, e.command), e.output ? el('pre', { class: 'fx-pre fx-preview-code' }, e.output) : '');
  if (!e.text && e.detail) return el('pre', { class: 'fx-pre fx-preview-code' }, e.detail);
  if (e.kind === 'other' && e.text) return el('pre', { class: 'fx-pre fx-preview-code' }, e.text);
  return '';
}

// HTML read as text: DOMParser runs no script, and each block becomes one paragraph.
function paragraphsOf(text, isHtml) {
  if (!isHtml) return String(text).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const doc = new DOMParser().parseFromString(String(text), 'text/html');
  const blocks = [...doc.body.querySelectorAll('p, li, h1, h2, h3, h4, pre')].filter((b) => !b.querySelector('p, li'));
  const lines = blocks.length ? blocks.map((b) => `${b.tagName === 'LI' ? '• ' : ''}${b.textContent.trim()}`) : [doc.body.textContent];
  return lines.map((l) => l.trim()).filter(Boolean);
}

const previewSection = (title, ...children) => el('section', { class: 'fx-section' }, el('h4', {}, title), ...children);

// Every fact about the action, as a list: what it is, where it stands, whom it is for, why, where, when.
function previewFacts(e, viewId) {
  const live = liveBlock(e, viewId);
  const rows = [
    ['Type', kindLabelOf(e) ?? e.kind],
    ['Catégorie', e.category],
    ['Action', e.verb],
    ['Statut', statusOf(e)],
    e.isDanger ? ['Attention', 'Ne se reprend pas'] : null,
    e.isCancelled ? ['Note', 'Mis de côté dans Claudar ; le brouillon reste dans Slack'] : null,
    e.isSending ? ['Envoi', 'Demandé à la session'] : null,
    e.isUnsure ? ['Envoi', 'Désactivé : la session qui a écrit ce brouillon n’est pas certaine'] : null,
    e.to ? ['Pour', e.to] : null,
    e.why ? ['Pourquoi', localized(el('span', {}, e.why), e.why)] : null,
    e.folder ? ['Dossier', e.folder] : null,
    e.at ? ['Quand', `${new Date(e.at).toLocaleString(uiLocale(), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} · ${relativeTime(e.at)}`] : null,
    live ? ['Maintenant', live] : null,
  ].filter((row) => row?.[1]);
  return el('dl', { class: 'fx-facts' }, ...rows.flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, value)]));
}
const previewDetails = (e, viewId) => previewSection('Détails', previewFacts(e, viewId));
function previewRules(e, viewId, close) {
  const rules = dialogRules(e, viewId, close);
  return rules ? previewSection('Règles', rules) : '';
}

// Jira returns summaries with their HTML entities escaped.
const decodeEntities = (text) => new DOMParser().parseFromString(String(text), 'text/html').body.textContent;

export function cardTitle(e) {
  if (e.kind === 'worktree') return worktreeTitle(e);
  if (e.kind === 'jira') return `${e.ref.key}${e.title ? ` · ${decodeEntities(e.title)}` : ''}`;
  if (e.kind === 'jira_draft') return `Commentaire sur ${e.ref?.key ?? ''}`;
  // A command run with no description carries the command as its title: say so instead of repeating it.
  if (e.kind === 'machine') return e.title && !String(e.command ?? '').startsWith(e.title.slice(0, 40)) ? e.title : 'Commande lancée sans description';
  return e.title || (e.to ? `À ${e.to}` : e.ref?.file?.split('/').pop().replace(/\.md$/, '') ?? '');
}

// The header, the same in both views and all a card shows: type and action, title, status, category.
// The gestures, the outside link and every other detail are in the preview the card opens.
const cardHead = (e, { verb = e.verb, title }) => [el('div', { class: 'fx-head' },
  el('span', { class: 'fx-kind' }, `${kindLabelOf(e) ?? e.kind} · ${verb ?? ''}`),
  title,
  statusChip(e),
  el('span', { class: 'fx-cat' }, e.category ?? ''))];

function cardTitleNode(e) {
  const title = el('span', { class: `fx-title${e.kind === 'machine' ? ' is-summary' : ''}` }, cardTitle(e));
  // A command run with no description gets its sentence from Haiku, like a tool line in the conversation.
  if (e.kind === 'machine' && e.command && cardTitle(e) === 'Commande lancée sans description') {
    const sentence = explainCall('Bash', { command: e.command }, (text) => { if (text) title.textContent = text; });
    if (sentence) title.textContent = sentence;
  }
  if (e.kind === 'other' && e.call) {
    const sentence = explainCall(e.call.name, e.call.input, (text) => { if (text) { title.textContent = text; title.classList.add('is-summary'); } });
    if (sentence) { title.textContent = sentence; title.classList.add('is-summary'); }
    title.title = e.title;
  }
  return e.why && title.textContent === e.why ? localized(title, e.why) : title;
}

const watchSeen = (node, isNew) => {
  // Watched once it is in the page: a card observed while detached reads as off screen and is dropped.
  const watch = (framesLeft) => requestAnimationFrame(() => (node.isConnected ? seenObserver.observe(node) : framesLeft > 0 && watch(framesLeft - 1)));
  if (isNew && seenObserver) watch(10);
  return node;
};

function groupSelect(current) {
  return el('select', { class: 'fx-move-to', 'aria-label': 'Groupe' }, ...TOPS.map((t) => el('optgroup', { label: t.title },
    ...t.groups.map((g) => el('option', { value: g.id, selected: g.id === current || null }, g.title)))));
}

async function changeRules(viewId, request) {
  const res = await request;
  if (!res.ok) { toast(`Règle refusée : ${res.data?.message ?? res.data?.code ?? res.status}`); return false; }
  // A setting or a rule holds for every session: each view already read is read again now, not when next shown.
  for (const [id, view] of effectViews) {
    view.at = 0;
    if (id === viewId || view.list) loadEffects(id);
  }
  return true;
}

const NOTICE_MS = 8_000;
function showRuleNotice(text, actions) {
  document.querySelector('.fx-notice')?.remove();
  const node = el('div', { class: 'fx-notice', role: 'status' }, el('span', {}, text), ...actions.map(([label, act]) => ui.button(label, { size: 'sm', onclick: () => { node.remove(); act(); } })));
  document.body.append(node);
  setTimeout(() => node.remove(), NOTICE_MS);
}

// Where a rule sends its card: its category, unticked by default for some, or the list of rules.
function showDestination(viewId, { group, isRuleList = false }, effectId) {
  isSettingsOpen = isRuleList;
  if (!isRuleList) {
    rememberUi(HIDDEN_KEY, hiddenOf(effectsViewOf(viewId)).filter((k) => k !== group));
    revealEffect(viewId, group, effectId);
  }
  paintEffects(viewId);
  updateEffectsBadge();
  requestAnimationFrame(() => {
    const find = (target) => document.querySelector(`.addon-effects ${target}`);
    if (isRuleList) { find('.fx-ignored')?.scrollIntoView({ behavior: 'smooth' }); return; }
    const found = find(`.fx-card[data-effect="${CSS.escape(effectId)}"]`) ?? find(`.fx-card[data-group="${group}"]`);
    // Skipped cards only have an estimated size: the scroll would land beside the card.
    found?.closest('.addon-effects').classList.add('is-measured');
    found?.scrollIntoView({ block: 'center' });
    found?.classList.add('is-found');
  });
}

const RULE_GESTURES = [
  { verb: 'approve', glyph: '✓', label: 'Approuver', text: '✓ Approuver', question: 'Approuver quoi ?' },
  { verb: 'hide', glyph: '⊘', label: 'Cacher', text: '⊘ Cacher', question: 'Cacher quoi ?' },
  { verb: 'move', glyph: '⇄', label: 'Classer dans…', text: '⇄ Classer', question: 'Classer quoi, et où ?' },
];

// The gestures of a card or of its dialog. The pressed one stays marked and its choices open in the
// flow under it, never floating: a panel would cut them off. Each asks how far it goes, in every session.
function ruleGestures(e, viewId, { isWritten = false, onDone = () => {} } = {}) {
  if (!e.scopes?.length) return { buttons: [], panel: '' };
  const view = effectsViewOf(viewId);
  const gestures = RULE_GESTURES.filter((g) => g.verb !== 'approve' || e.group !== 'approved');
  const panel = el('div', { class: 'fx-choose', hidden: true, onclick: (ev) => ev.stopPropagation() });
  const buttons = gestures.map((g) => {
    const onclick = (ev) => {
      ev.stopPropagation();
      const isClosing = ev.currentTarget.getAttribute('aria-pressed') === 'true';
      view.openRule = isClosing ? null : { id: e.id, verb: g.verb };
      mark(isClosing ? null : g);
    };
    return isWritten ? ui.button(g.text, { onclick }) : ui.iconButton(g.glyph, { label: g.label, class: 'fx-draft-act', onclick });
  });
  const apply = async (verb, scope, group) => {
    const name = scope.label === 'Seulement ceci' ? cardTitle(e) || scope.match : scope.label;
    for (const b of panel.querySelectorAll('button')) b.disabled = true;
    const isSaved = await changeRules(viewId, api.addRule({ match: scope.match, do: verb, group, label: name }));
    for (const b of panel.querySelectorAll('button')) b.disabled = false;
    if (!isSaved) return;
    view.openRule = null;
    mark(null);
    onDone();
    showRuleNotice(ruleNotice(verb, name, group ? groupTitleOf(group) : ''), [
      ['Voir', () => showDestination(viewId, ruleDestination(verb, group), e.id)],
      ['Annuler', () => changeRules(viewId, api.removeRule({ match: scope.match }))],
    ]);
  };
  const mark = (open) => {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(gestures[i] === open)));
    panel.hidden = !open;
    if (!open) return;
    const pick = open.verb === 'move' ? groupSelect(e.group) : null;
    panel.replaceChildren(el('b', {}, open.question), pick ?? '', ...e.scopes.map((scope) => ui.button(scope.label === 'Seulement ceci' ? 'Seulement ceci' : `Tout « ${scope.label} »`, { size: 'sm', onclick: () => apply(open.verb, scope, pick?.value ?? null) })));
  };
  mark(view.openRule?.id === e.id ? gestures.find((g) => g.verb === view.openRule.verb) : null);
  return { buttons, panel };
}

function dialogRules(e, viewId, close) {
  const { buttons, panel } = ruleGestures(e, viewId, { isWritten: true, onDone: close });
  return buttons.length ? el('div', { class: 'fx-rulebar' }, el('div', { class: 'fx-rule-verbs' }, ...buttons), panel) : '';
}

const RULE_VERBS = { approve: 'approuvé', hide: 'caché', move: 'classé' };

async function publishRules(button) {
  button.disabled = true;
  const res = await api.publish();
  button.disabled = false;
  if (res.ok) toast(`Demande de fusion ouverte : ${res.data.url}`);
  else toast(res.data?.code === 'nothing_to_publish' ? 'Rien de nouveau à publier.' : `Publication refusée : ${res.data?.message ?? res.data?.code}`);
}

// What is hidden by default, the rules made and where each comes from, and the maintainer's publishing.
function settingsBlock(viewId) {
  const { hidden = 0, rules = [], hiddenGroups = [], isAdmin = false } = effectsViewOf(viewId).payload ?? {};
  const tick = (isOn, text, onchange) => el('label', { class: 'fx-tick' }, el('input', { type: 'checkbox', checked: isOn || null, onchange }), text);
  const byDefault = TOPS.map((t) => el('div', { class: 'fx-default-top' }, el('b', {}, t.title), ...t.groups.map((g) => tick(hiddenGroups.includes(g.id), g.title, (ev) => {
    rememberUi(HIDDEN_KEY, null);
    changeRules(viewId, api.configure({ hiddenGroups: ev.target.checked ? [...hiddenGroups, g.id] : hiddenGroups.filter((id) => id !== g.id) }));
  }))));
  const rows = ui.pager(rules, { key: 'effects:rules', render: (r) => el('li', {}, el('span', { class: 'fx-ignored-name' }, r.label),
    el('span', { class: 'muted' }, RULE_VERBS[r.do] ?? r.do, r.group ? ` · ${groupTitleOf(r.group)}` : ''),
    r.isShared ? el('span', { class: 'muted' }, 'livrée avec Claudar') : ui.button('Retirer', { size: 'sm', onclick: () => changeRules(viewId, api.removeRule({ match: r.match })) })) });
  const publish = isAdmin ? ui.button('Publier pour tous', { size: 'sm', onclick: (ev) => publishRules(ev.currentTarget) }) : '';
  return el('section', { class: 'fx-ignored' },
    el('p', { class: 'muted' }, `Réglages des effets · ${hidden} cachées par tes règles`),
    el('h4', {}, 'Cachés par défaut'), el('div', { class: 'fx-defaults' }, ...byDefault),
    el('h4', {}, 'Règles'), rows.length ? el('ul', {}, ...rows) : el('p', { class: 'muted' }, 'Aucune règle pour l’instant.'),
    tick(isAdmin, 'Je maintiens ce dépôt', (ev) => changeRules(viewId, api.configure({ isAdmin: ev.target.checked }))), publish);
}

// A description the session wrote in the other language is shown in the interface's, the original on
// hover. Asked only for what comes on screen, one job for all that shows together.
const translations = new Map();
let waiting = [];
let flush = null;
async function translateWaiting() {
  const batch = waiting.splice(0, 40);
  flush = waiting.length ? setTimeout(translateWaiting, 0) : null;
  const texts = await translateAll(batch.map((w) => w.text));
  batch.forEach((w, i) => {
    if (!texts[i]) return;
    translations.set(w.text, texts[i]);
    w.apply(texts[i]);
  });
}
const onScreen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    onScreen.unobserve(entry.target);
    waiting.push(entry.target.fxTranslate);
    flush ??= setTimeout(translateWaiting, 150);
  }
}) : null;

function localized(node, text) {
  if (!translateAll || !needsTranslation(text, document.documentElement.lang)) return node;
  const apply = (translation) => { node.textContent = translation; node.title = text; };
  if (translations.has(text)) apply(translations.get(text));
  else if (onScreen) { node.fxTranslate = { text, apply }; onScreen.observe(node); }
  return node;
}

// An open draft is sent, edited or deleted from its card; the text itself is edited in the preview.
const cardDraftActions = (e, viewId) => (isLatestDraft(e, viewId) ? fxActions(...draftButtons(e, viewId, { onEdit: () => openPreview(e, viewId, { isEditing: true }) })) : '');

// One action as it was at that moment: no history, no count, no message frame.
function card(e, viewId, { isNew = false } = {}) {
  const node = ui.card([...cardHead(e, { title: cardTitleNode(e) }), cardDraftActions(e, viewId), isNew ? el('span', { class: 'fx-new', role: 'img', 'aria-label': 'nouveau' }) : '', el('div', { class: 'fx-foot' }, when(e.at))], { tag: 'article', class: `fx-card fx-c-${e.kind} fx-k-${e.kind} fx-clickable${isNew ? ' is-new' : ''}`, title: 'Clic pour tous les détails',
    onclick: (ev) => { if (!ev.target.closest('button, a, textarea, input, select')) openPreview(e, viewId); },
    'data-group': e.group, 'data-effect': e.id,
    'data-view': isNew ? viewId : null,
    'data-fx-id': isNew ? e.id : null });
  return watchSeen(node, isNew);
}

// One object in « Regrouper »: its header, then its history, always open, and nothing else.
function objectCard(o, actions, viewId, { isNew = false } = {}) {
  const latest = actions.filter((a) => a.object === o.object).at(0) ?? {};
  const first = o.entries[0];
  const verb = o.entries.filter((x) => !x.isObserved).map((x) => x.verb).filter((v, i, all) => all.indexOf(v) === i).join(' → ');
  // Newest first so that the page holds the latest entries; the list is drawn bottom up.
  const entries = el('ul', { class: 'fx-entries' }, ...ui.pager([...o.entries].reverse(), { key: pagerKeyOf(viewId, `entries:${o.object}`), render: (x) => el('li', { class: x.isObserved ? 'is-observed' : '' },
    el('time', { datetime: x.at }, new Date(x.at).toLocaleString(uiLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' })),
    el('span', {}, x.verb, x.isObserved ? ' (observé)' : ''), stateChip(x.state)) }));
  const node = ui.card([...cardHead({ ...latest, category: o.category }, { verb, title: latest.why && cardTitle(latest) === latest.why ? localized(el('span', { class: 'fx-title' }, latest.why), latest.why) : el('span', { class: 'fx-title' }, cardTitle(latest) || o.title || '') }), cardDraftActions(latest, viewId), entries, el('div', { class: 'fx-foot' }, when(latest.at))], { tag: 'article', class: `fx-card fx-c-${latest.kind ?? first?.kind} fx-k-${latest.kind ?? first?.kind} fx-clickable${isNew ? ' is-new' : ''}`, title: 'Clic pour tous les détails',
    onclick: (ev) => { if (!ev.target.closest('button, a, textarea, input, select')) openPreview(latest, viewId); },
    'data-view': isNew ? viewId : null, 'data-fx-id': isNew ? latest.id : null, 'data-group': latest.group, 'data-effect': latest.id });
  return watchSeen(node, isNew);
}

export const effectsAddon = () => effectsNode(currentViewId());

// The gear in the tab's header: the settings take the place of the cards.
let isSettingsOpen = false;
export function effectsHeadControl() {
  const button = ui.iconButton('⚙', { label: 'Réglages des effets', tone: 'ghost', size: 'sm', class: 'fx-gear', onclick: (ev) => {
    ev.stopPropagation();
    isSettingsOpen = !isSettingsOpen;
    for (const gear of document.querySelectorAll('.fx-gear')) gear.setAttribute('aria-pressed', String(isSettingsOpen));
    paintEffects(currentViewId());
  } });
  button.setAttribute('aria-pressed', String(isSettingsOpen));
  return button;
}

// « Catégories : Toutes ▾ », a multiple select: the menu stays open while
// the list redraws under it. Every box is ticked by default; unticking one hides that category, and a
// category that appears later is shown, since only the hidden ones are remembered.
const HIDDEN_KEY = 'effectsHiddenGroups';
const hiddenOf = (view) => hiddenKeysOf(recallUi(HIDDEN_KEY, null), view?.payload?.hiddenGroups ?? []);
let isPickerOpen = false;
let pickerScrollTop = 0;
document.addEventListener('click', (ev) => {
  if (!isPickerOpen || ev.target.closest?.('.fx-pick')) return;
  isPickerOpen = false;
  for (const menu of document.querySelectorAll('.fx-pick-menu')) menu.hidden = true;
  for (const b of document.querySelectorAll('.fx-pick-btn')) b.setAttribute('aria-expanded', 'false');
});
function categoryPicker(viewId, groups, hidden) {
  const newBadge = (n) => (n ? el('span', { class: 'fx-nav-new', title: `Pas encore vus à l’écran : ${n}` }, `+${n}`) : '');
  const choose = (next) => { rememberUi(HIDDEN_KEY, next); isPickerOpen = true; paintEffects(viewId); updateEffectsBadge(); };
  const visible = groups.filter((g) => !hidden.includes(g.key));
  const label = !hidden.length ? 'Toutes' : !visible.length ? 'Aucune' : visible.length === 1 ? visible[0].title : `${visible.length} catégories`;
  const option = (isOn, text, count, newCount, onclick) => el('button', { type: 'button', class: `fx-pick-opt fx-pick-cat${isOn ? ' on' : ''}`, role: 'option', 'aria-selected': String(isOn), onclick },
    el('span', { class: 'fx-pick-check', 'aria-hidden': 'true' }, isOn ? '✓' : ''), el('span', { class: 'fx-pick-name', title: text }, text), el('span', { class: 'fx-pick-new' }, newBadge(newCount)), el('span', { class: 'fx-nav-count' }, String(count)));
  const totalNew = visible.reduce((n, g) => n + g.newCount, 0);
  const menu = el('div', { class: 'fx-pick-menu fx-cats', role: 'listbox', 'aria-multiselectable': 'true', hidden: !isPickerOpen || null, onscroll: (ev) => { pickerScrollTop = ev.currentTarget.scrollTop; } },
    option(!hidden.length, 'Toutes', groups.reduce((n, g) => n + g.items.length, 0), totalNew, () => choose([])),
    ...TOPS.flatMap((t) => {
      const here = groups.filter((g) => g.top === t.key);
      if (!here.length) return [];
      const toggle = (g) => option(!hidden.includes(g.key), g.title, g.items.length, g.newCount, () => choose(hidden.includes(g.key) ? hidden.filter((k) => k !== g.key) : [...hidden, g.key]));
      // A heading that is its only group needs no row of its own.
      if (t.groups.length === 1) return here.map(toggle);
      const keys = here.map((g) => g.key);
      const isAllHidden = keys.every((k) => hidden.includes(k));
      return [ui.button(t.title, { class: 'fx-pick-top', onclick: () => choose(isAllHidden ? hidden.filter((k) => !keys.includes(k)) : [...new Set([...hidden, ...keys])]) }), ...here.map(toggle)];
    }));
  const button = el('button', { type: 'button', class: 'fx-pick-btn', 'aria-haspopup': 'listbox', 'aria-expanded': String(isPickerOpen), onclick: () => {
    isPickerOpen = menu.hidden;
    menu.hidden = !isPickerOpen;
    button.setAttribute('aria-expanded', String(isPickerOpen));
  } }, el('span', { class: 'fx-pick-prefix' }, 'Catégories : '), el('b', {}, label), newBadge(totalNew), el('span', { class: 'fx-pick-chev', 'aria-hidden': 'true' }, '▾'));
  // Ticking a box redraws the list: the menu stays where it was scrolled.
  if (isPickerOpen) requestAnimationFrame(() => { menu.scrollTop = pickerScrollTop; });
  return el('div', { class: `fx-pick${hidden.length ? ' active' : ''}` }, button, menu);
}

// « Regrouper », beside the category filter: one card per object instead of one per action.
const GROUPED_KEY = 'effectsGrouped';
function groupToggle(viewId, isGrouped) {
  return el('button', { type: 'button', class: `fx-pick-btn fx-toggle${isGrouped ? ' active' : ''}`, 'aria-pressed': String(isGrouped),
    title: isGrouped ? 'Revenir à une carte par action, dans l’ordre où elles se sont passées' : 'Une carte par objet (un brouillon, un ticket, une PR ou MR), avec tout ce qui lui est arrivé',
    'aria-label': 'Regrouper', onclick: () => { rememberUi(GROUPED_KEY, isGrouped ? null : true); paintEffects(viewId); } }, fxIcon('group'));
}

const pagerKeyOf = (viewId, section) => `effects:${viewId}:${section}`;

function sectionsOf(viewId) {
  const { list, observed } = effectsViewOf(viewId);
  const hiddenTitles = EFFECT_GROUPS.filter((g) => hiddenOf(effectsViewOf(viewId)).includes(g.key)).map((g) => g.title);
  return recallUi(GROUPED_KEY, false)
    ? sectionsByCategory(filterByCategory(groupByObject(list, observed ?? []), hiddenTitles), EFFECT_GROUPS.map((g) => g.title))
    : [{ title: '', items: filterByCategory(listedOf(effectsViewOf(viewId)), hiddenTitles) }];
}

function revealEffect(viewId, group, effectId) {
  const sections = sectionsOf(viewId);
  const holds = (item) => (item.entries ?? [item]).some((e) => e.id === effectId);
  const isWanted = sections.some((s) => s.items.some(holds)) ? holds : (item) => (item.group ?? effectsViewOf(viewId).list.find((e) => e.object === item.object)?.group) === group;
  for (const s of sections) ui.pager.reveal(pagerKeyOf(viewId, s.title), s.items, isWanted);
}

function effectsNode(viewId) {
  const shell = (...children) => el('div', { class: 'addon-effects', 'data-addon': 'effects', 'data-view': viewId ?? '' }, ...children);
  if (!viewId) return shell(el('p', { class: 'muted' }, 'Choisis une session.'));
  const { list } = ensureLoaded(viewId);
  if (!list) return shell(skeleton({ kind: 'cards', count: 3, label: 'Lecture des effets de la session' }));
  if (isSettingsOpen) return shell(settingsBlock(viewId), repoHooksBlock(splitView(viewId).sessionId, () => paintEffects(viewId)));
  if (effectsViewOf(viewId).hasFailed) return shell(ui.empty('Les effets de la session n’ont pas pu être lus. Claudar réessaie.'));
  const isAgent = Boolean(splitView(viewId).agentId);
  const fresh = unseenIdsOf(viewId, list);
  const groups = EFFECT_GROUPS.map((g) => ({ ...g, items: list.filter((e) => isInEffectGroup(e, g)) })).filter((g) => g.items.length)
    .map((g) => ({ ...g, newCount: g.items.filter((e) => fresh.has(e.id)).length }));
  const hidden = hiddenOf(effectsViewOf(viewId)).filter((k) => groups.some((g) => g.key === k));
  const isGrouped = Boolean(recallUi(GROUPED_KEY, false));
  const nav = el('div', { class: 'fx-nav' }, groups.length > 1 || hidden.length ? categoryPicker(viewId, groups, hidden) : '', list.length ? groupToggle(viewId, isGrouped) : '');
  const isObjectNew = (o) => o.entries.some((x) => fresh.has(x.id));
  // A card drawn again on scrolling back must not light up once seen.
  const isStillNew = (id) => fresh.has(id) && !(recallUi(SEEN_KEY, {})[viewId] ?? []).includes(id);
  const cards = isGrouped
    ? sectionsOf(viewId).map((s) => {
      const newCount = s.items.filter(isObjectNew).length;
      return el('section', { class: 'fx-group' },
        el('h3', { class: 'stats-h' }, s.title, ' ', el('span', { class: 'fx-nav-count' }, String(s.items.length)), newCount ? el('span', { class: 'fx-nav-new' }, `+${newCount}`) : ''),
        ...ui.pager(s.items, { key: pagerKeyOf(viewId, s.title), render: (o) => objectCard(o, list, viewId, { isNew: o.entries.some((x) => isStillNew(x.id)) }) }));
    })
    : ui.pager(sectionsOf(viewId)[0].items, { key: pagerKeyOf(viewId, ''), render: (e) => card(e, viewId, { isNew: isStillNew(e.id) }) });
  const shown = shownActions(listedOf(effectsViewOf(viewId)), hidden);
  return shell(
    nav,
    el('p', { class: 'muted fx-lead' }, isAgent
      ? (!shown.length ? 'Ce sous-agent n’a rien fait hors de lui-même.' : `${shown.length} action${shown.length > 1 ? 's' : ''} de ce sous-agent.`)
      : (shown.length ? `${shown.length} action${shown.length > 1 ? 's' : ''} hors de la session.` : 'Rien hors de la session pour l’instant.')),
    el('div', { class: 'fx-list' }, ...cards),
    repoHooksBlock(splitView(viewId).sessionId, () => paintEffects(viewId)));
}
