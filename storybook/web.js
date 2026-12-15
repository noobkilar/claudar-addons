const WORDS = {
  en: {
    none: 'No session selected.', empty: 'No story yet: a story shows when the session writes it, writes its component, or names it.',
    down: (url) => `Storybook does not answer at ${url}.`, start: 'Start it from the project (usually « npm run storybook »), or set addons.storybook.url in the profile.',
    retry: 'Try again', error: 'No list: restart Claudar to load the server module.', edited: 'edited', opened: 'opened', tab: 'Open in a tab ↗', more: 'Only the first 50 are shown.',
  },
  fr: {
    none: 'Aucune session sélectionnée.', empty: 'Aucune story pour l’instant : elle apparaît quand la session l’écrit, écrit son composant ou la nomme.',
    down: (url) => `Storybook ne répond pas sur ${url}.`, start: 'Lance-le depuis le projet (souvent « npm run storybook »), ou règle addons.storybook.url dans le profil.',
    retry: 'Réessayer', error: 'Pas de liste : redémarre Claudar pour charger le module serveur.', edited: 'modifiée', opened: 'ouverte', tab: 'Ouvrir dans un onglet ↗', more: 'Seules les 50 premières sont montrées.',
  },
};
const PAGE = 50;

export default function register(claudar) {
  const { el } = claudar;
  const lists = new Map();
  const words = () => WORDS[String(claudar.locale?.() ?? '').startsWith('fr') ? 'fr' : 'en'];
  const button = (label, onclick) => claudar.ui?.button(label, { size: 'sm', onclick }) ?? el('button', { type: 'button', onclick }, label);
  const listOf = (id) => lists.get(id) ?? lists.set(id, { data: null, isStale: true, pending: null }).get(id);

  function load(id) {
    const list = listOf(id);
    list.isStale = false;
    list.pending ??= claudar.api.get(`/list?sessionId=${encodeURIComponent(id)}`)
      .then((res) => { list.data = res.ok ? res.data : { hasFailed: true }; })
      .catch(() => { list.data = { hasFailed: true }; })
      .finally(() => { list.pending = null; claudar.rerender(); });
    return list.pending;
  }

  claudar.on('entries', ({ sessionId }) => { if (lists.has(sessionId)) { lists.get(sessionId).isStale = true; claudar.rerender(); } });
  claudar.on('session', () => claudar.rerender());

  const downNote = (url) => [el('p', {}, words().down(url)), el('p', { class: 'muted' }, words().start)];

  // Asked again at the click: the Storybook of the card may have stopped since.
  async function play(sessionId, story) {
    await load(sessionId);
    const { data } = listOf(sessionId);
    const title = `${story.title} · ${story.name}`;
    if (!data.isUp) return claudar.openReader(title, el('div', { style: 'padding:24px' }, ...downNote(data.url)));
    const address = `${data.url}/?path=/story/${encodeURIComponent(story.id)}`;
    const view = el('div', { style: 'display:grid;grid-template-rows:auto minmax(0,1fr);height:100%' },
      el('p', { style: 'margin:0;padding:6px 14px;font-size:12px;text-align:right' }, el('a', { href: address, target: '_blank', rel: 'noreferrer' }, words().tab)),
      el('iframe', { src: address, title, style: 'width:100%;height:100%;border:0' }));
    claudar.openReader(title, view);
    // A closed dialog keeps its content: the frame would go on running.
    view.closest('dialog')?.addEventListener('close', () => view.remove(), { once: true });
  }

  function card(sessionId, story) {
    const attrs = { type: 'button', title: story.file, style: 'display:block;width:100%;margin:0 0 8px;text-align:left;font:inherit;color:inherit;cursor:pointer', onclick: () => play(sessionId, story) };
    const content = [
      el('div', { style: 'display:flex;align-items:center;gap:8px' }, el('strong', { style: 'flex:1;min-width:0;overflow-wrap:anywhere' }, story.name), claudar.ui?.chip(words()[story.why], { tone: story.why === 'edited' ? 'accent' : 'info' })),
      el('div', { class: 'muted', style: 'font-size:12px;overflow-wrap:anywhere' }, story.title),
    ];
    return claudar.ui?.card(content, { ...attrs, tag: 'button' }) ?? el('button', attrs, ...content);
  }

  function cards(sessionId, stories) {
    const draw = (story) => card(sessionId, story);
    if (claudar.ui?.pager) return claudar.ui.pager(stories, { key: `storybook:${sessionId}`, render: draw });
    return [...stories.slice(0, PAGE).map(draw), stories.length > PAGE && el('p', { class: 'muted' }, words().more)];
  }

  return {
    render() {
      const session = claudar.session();
      if (!session) return el('p', { class: 'muted' }, words().none);
      const list = listOf(session.id);
      if (list.isStale && !list.pending) load(session.id);
      const { data } = list;
      if (!data) return claudar.skeleton?.({ kind: 'cards' }) ?? el('p', { class: 'muted' }, '…');
      if (data.hasFailed) return el('div', {}, el('p', { class: 'muted' }, words().error), button(words().retry, () => load(session.id)));
      claudar.setBadge?.(data.stories.length);
      if (!data.isUp) return el('div', {}, ...downNote(data.url), button(words().retry, () => load(session.id)));
      if (!data.stories.length) return el('p', { class: 'muted' }, words().empty);
      return el('div', {}, ...[cards(session.id, data.stories)].flat().filter(Boolean));
    },
  };
}
