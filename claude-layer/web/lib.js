// Behind with no known build: part of the layer could not be measured, so the lag is a minimum.
const buildsText = ({ behind: n, installed }) => (installed
  ? `${n} ${n > 1 ? 'builds' : 'build'} en retard`
  : `au moins ${n} ${n > 1 ? 'builds' : 'build'} en retard`);
export const nameOf = (layer) => (layer.kind === 'source' ? `Couche ${layer.label}` : layer.kind === 'project' ? `Projet ${layer.label}` : layer.label);
export const buildText = ({ installed, latest }) => {
  if (!installed && !latest) return null;
  if (!installed || !latest || installed.build === latest.build) return `build ${(installed ?? latest).build}`;
  return `build ${installed.build} → ${latest.build}`;
};

const titleOf = (layer) => [buildText(layer), layer.catchUp && `À lancer dans le projet : ${layer.catchUp}`].filter(Boolean).join('\n');

// What the footer says of one session: only what is due, and which buttons go with it.
export function lineOf({ status, sessionId }) {
  const nothing = { chips: [], buttons: [], isRunDisabled: false, holdsRelaunch: false };
  const session = status?.sessions?.[sessionId];
  if (!session) return nothing;
  const due = session.layers.map((key) => status.layers[key]).filter((layer) => layer?.behind > 0);
  const chips = due.map((layer) => ({ text: `${nameOf(layer)} : ${buildsText(layer)}`, tone: 'warn', title: titleOf(layer) }));
  const { run } = status;
  if (session.isRunOwn && run.state === 'running') return { ...nothing, chips: [{ text: 'Mise à jour de la couche en cours…', tone: 'info', title: '' }], buttons: ['log'], holdsRelaunch: true };
  if (session.isRunOwn && run.state === 'failed') return { ...nothing, chips: [...chips, { text: `La mise à jour a échoué : ${run.lastError ?? `code ${run.exitCode}`}`, tone: 'danger', title: '' }], buttons: ['log', ...(session.canUpdate ? ['script', 'retry'] : [])], holdsRelaunch: session.canUpdate };
  if (!session.canUpdate || !due.some((layer) => layer.kind === 'source')) return { ...nothing, chips };
  return { chips, buttons: ['script', 'run'], isRunDisabled: run.state === 'running', holdsRelaunch: true };
}

// The panel: the selected session's layers first, the others after, then the sessions to relaunch.
export function panelOf({ status, sessionId }) {
  const own = status.sessions[sessionId]?.layers ?? [];
  const listed = (keys) => keys.map((key) => ({ key, ...status.layers[key] }));
  return {
    own: listed(own),
    others: listed(Object.keys(status.layers).filter((key) => !own.includes(key))).sort((a, b) => (b.behind ?? 0) - (a.behind ?? 0) || nameOf(a).localeCompare(nameOf(b))),
    stale: Object.entries(status.sessions).filter(([, s]) => s.staleLayers.length).map(([id, s]) => ({ id, title: s.title ?? id.slice(0, 8), reason: s.staleLayers.join(', ') })),
    errors: status.sources.map((source) => source.error).filter(Boolean),
  };
}

export const lagOf = (layer) => {
  if (layer.kind === 'personal') return { text: 'suivi', tone: 'neutral', title: 'Sans numéro de build : seuls ses changements sont suivis' };
  if (layer.behind === null) return { text: 'inconnu', tone: 'neutral', title: 'Pas de branche distante à comparer, ou un historique incomplet' };
  return layer.behind ? { text: buildsText(layer), tone: 'warn', title: '' } : { text: 'à jour', tone: 'ok', title: '' };
};

// Colours and redrawn progress lines are for a terminal.
export const plainLine = (line) => (String(line).split('\r').filter(Boolean).at(-1) ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
