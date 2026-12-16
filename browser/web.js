// The Navigateur: the pages the selected session opened with claudar-open, newest on top, and the
// picked one in a frame. A page that refuses framing keeps its note and « Ouvrir dans Chrome ».
// The frame is another origin: its own history is out of reach, so « Retour » walks the addresses
// set from here.
const BV_AUTO_KEY = 'browser.autoOpen';
const BV_AUTO_MS = 3_000;

// What the Navigateur's address bar was given: a path on the page shown, a local host typed bare, or a URL.
export function addressTarget(typed, current) {
  const text = String(typed).trim();
  if (!text) return null;
  const isBareHost = /^(localhost|127\.0\.0\.1)(:\d+)?([/?#]|$)/i.test(text);
  const isAbsolute = /^https?:\/\//i.test(text);
  try {
    const url = isBareHost ? new URL(`http://${text}`) : isAbsolute ? new URL(text) : new URL(text.startsWith('/') ? text : `/${text}`, current);
    return { url: url.href, isLocal: ['localhost', '127.0.0.1'].includes(url.hostname) };
  } catch {
    return null;
  }
}

export default function register(claudar) {
  let bvNode = null;
  let bvFor = null;
  let bvPages = null;
  let bvPicked = null;
  let bvTrail = [];


  const bvLabelOf = (p) => p.title || p.url.replace(/^https?:\/\//, '');
  const bvOpenOutside = (url) => window.open(url, '_blank', 'noopener');

  const bvSessionOf = () => { const view = claudar.viewId(); return view && !String(view).includes(':') ? view : null; };
  function browserAutoToggle() {
    return claudar.el('label', { class: 'head-switch', title: 'Ouvrir quand la session montre une page, refermer quand elle s’arrête' },
      claudar.el('input', { type: 'checkbox', role: 'switch', checked: claudar.recall(BV_AUTO_KEY, true) ? '' : null, onchange: (ev) => claudar.remember(BV_AUTO_KEY, ev.target.checked), onclick: (ev) => ev.stopPropagation() }),
      claudar.el('span', { class: 'head-switch-track', 'aria-hidden': 'true' }), 'Auto');
  }

  // The viewer and not the frame: the bar stays, and the page is not reloaded.
  const bvToggleScreen = (viewer) => (document.fullscreenElement ? document.exitFullscreen() : viewer.requestFullscreen());

  function bvPick(page) {
    bvPicked = page.id;
    bvTrail = [page.url];
    bvPaint();
  }

  function bvItem(p) {
    return claudar.el('button', { type: 'button', role: 'option', class: `sc-item${p.id === bvPicked ? ' is-picked' : ''}`, 'aria-selected': String(p.id === bvPicked), title: p.url, onclick: () => bvPick(p) },
      claudar.el('span', { class: 'sc-item-title' }, bvLabelOf(p)),
      p.note ? claudar.el('span', { class: 'bv-note' }, p.note) : '',
      claudar.el('span', { class: 'sc-item-meta' },
        p.isFramable ? '' : claudar.el('span', { class: 'sc-state' }, 'dans Chrome'),
        claudar.el('span', { class: 'sc-item-ago' }, claudar.relativeTime(p.at))));
  }

  function bvViewer(page) {
    const current = bvTrail.at(-1) ?? page.url;
    if (!page.isFramable) {
      return claudar.el('div', { class: 'bv-viewer bv-refused' },
        page.note ? claudar.el('p', { class: 'bv-note-big' }, page.note) : '',
        claudar.el('p', { class: 'muted' }, 'Cette page refuse d’être affichée dans Claudar.'),
        claudar.ui.button('Ouvrir dans Chrome', { tone: 'primary', onclick: () => bvOpenOutside(page.url) }));
    }
    const frame = claudar.el('iframe', { class: 'bv-frame', src: current, title: bvLabelOf(page), referrerpolicy: 'no-referrer' });
    const address = claudar.el('input', { class: 'bv-address', value: current, 'aria-label': 'Adresse', onkeydown: (ev) => {
      if (ev.key !== 'Enter') return;
      const next = addressTarget(ev.target.value, bvTrail.at(-1) ?? page.url);
      if (!next) return;
      // Claudar's frame-src only lets local pages in.
      if (!next.isLocal) { bvOpenOutside(next.url); ev.target.value = bvTrail.at(-1) ?? page.url; return; }
      bvTrail.push(next.url);
      frame.src = next.url;
      ev.target.value = next.url;
      back.disabled = false;
    } });
    const back = claudar.ui.button('←', { size: 'sm', title: 'Retour', disabled: bvTrail.length > 1 ? null : '', onclick: () => { bvTrail.pop(); bvPaint(); } });
    return claudar.el('div', { class: 'bv-viewer' },
      claudar.el('div', { class: 'bv-bar' },
        back,
        claudar.ui.button('⟳', { size: 'sm', title: 'Recharger', onclick: () => { frame.src = 'about:blank'; requestAnimationFrame(() => { frame.src = bvTrail.at(-1) ?? page.url; }); } }),
        address,
        claudar.ui.button('Plein écran', { size: 'sm', onclick: (ev) => bvToggleScreen(ev.target.closest('.bv-viewer')) }),
        claudar.ui.button('Ouvrir dans Chrome', { size: 'sm', onclick: () => bvOpenOutside(bvTrail.at(-1) ?? page.url) })),
      page.note ? claudar.el('div', { class: 'bv-note-line' }, page.note) : '',
      frame);
  }

  function bvPaint() {
    if (!bvNode) return;
    const pages = bvPages ?? [];
    if (!pages.some((p) => p.id === bvPicked)) { bvPicked = pages[0]?.id ?? null; bvTrail = pages[0] ? [pages[0].url] : []; }
    const picked = pages.find((p) => p.id === bvPicked);
    claudar.setBadge(0);
    if (!pages.length) {
      bvNode.replaceChildren(claudar.ui.empty('Aucune page. La session en montre une avec claudar-open.', { class: 'addon-empty-state' }));
      return;
    }
    claudar.ui.pager.reveal('browser', pages, (p) => p.id === bvPicked);
    const list = claudar.el('div', { class: 'sc-list bv-list', role: 'listbox', 'aria-label': 'Pages' }, ...claudar.ui.pager(pages, { key: 'browser', render: bvItem }));
    const oldScroll = bvNode.querySelector('.bv-list')?.scrollTop ?? 0;
    bvNode.replaceChildren(claudar.el('div', { class: 'bv-split' }, list, picked ? bvViewer(picked) : claudar.el('div')));
    list.scrollTop = oldScroll;
  }

  async function bvLoad() {
    const sessionId = bvFor;
    const res = await claudar.api.get(`/pages?sessionId=${encodeURIComponent(sessionId)}`).catch(() => ({ ok: false }));
    if (sessionId !== bvFor) return;
    if (!res.ok) {
      bvNode.replaceChildren(claudar.ui.empty('Les pages n’ont pas pu être lues.', { class: 'addon-empty-state' }), claudar.ui.button('Réessayer', { size: 'sm', onclick: bvLoad }));
      return;
    }
    bvPages = res.data.pages;
    bvPaint();
  }

  // Server event: a session opened a page. With Auto on, the selected session's page comes forward.
  function browserPageAdded({ sessionId, page }) {
    if (sessionId !== bvSessionOf()) return;
    if (sessionId === bvFor && bvPages) {
      bvPages = [page, ...bvPages.filter((p) => p.id !== page.id)];
      bvPicked = page.id;
      bvTrail = [page.url];
      bvPaint();
    }
    if (claudar.recall(BV_AUTO_KEY, true)) {
      if (sessionId !== bvFor) { bvPicked = page.id; bvTrail = [page.url]; }
      claudar.autoTab.reopen();
    }
  }

  // A page has no end of its own: it stays while the session works or waits on the developer.
  function browserAutoTick() {
    if (!claudar.autoTab.has()) return;
    if (!claudar.recall(BV_AUTO_KEY, true) || !['working', 'blocked'].includes(claudar.session()?.status)) claudar.autoTab.sync(false);
  }

  // The same section comes back on every render while the session stays: a frame moved or rebuilt reloads.
  let bvSection = null;
  function browserAddon() {
    const sessionId = bvSessionOf();
    if (sessionId !== bvFor) { const keep = bvPicked; bvFor = sessionId; bvPages = null; bvNode = null; bvSection = null; bvPicked = keep; }
    if (bvSection) return bvSection;
    if (!sessionId) return claudar.el('section', { class: 'addon addon-browser', 'data-addon': 'browser' }, claudar.ui.empty('Choisis une session.', { class: 'addon-empty-state' }));
    bvNode = claudar.el('div', { class: 'bv-body' }, claudar.skeleton({ count: 2, label: 'Chargement des pages' }));
    bvSection = claudar.el('section', { class: 'addon addon-browser', 'data-addon': 'browser' }, bvNode);
    bvLoad();
    return bvSection;
  }

  claudar.on('pages', browserPageAdded);
  setInterval(browserAutoTick, BV_AUTO_MS).unref?.();
  return { render: browserAddon, headControl: browserAutoToggle };
}
