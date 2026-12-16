export default function register(claudar) {
  // The API client: the calls the selected session sent through claudar-api (and the developer's own), the
  // list on the left; the picked call's response, request and endpoint doc on the right. A call held
  // for the developer's click sits on top of the list with « Envoyer » and « Annuler ».
  const AV_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  let avNode = null;
  let avFor = null;
  let avCalls = null;
  let avPending = [];
  let avPicked = null;
  let avTab = 'response';
  let avEditor = null;
  let avFresh = null;
  let hasLoadFailed = false;
  const settlingIds = new Set();
  const avDocs = new Map();
  const AV_MASK = '•••';

  const avSessionOf = () => { const view = claudar.viewId?.() ?? null; return view && !String(view).includes(':') ? view : null; };
  const avStatusClass = (c) => (c.error || !c.response ? 'is-failed' : c.response.status < 300 ? 'is-success' : c.response.status < 500 ? 'is-warn' : 'is-failed');
  const avPathOf = (url) => { try { const u = new URL(url); return `${u.pathname}${u.search}`; } catch { return url; } };
  const avHostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };
  const avSizeOf = (bytes) => { const unit = claudar.locale?.() === 'en' ? 'B' : 'o'; return bytes < 1024 ? `${bytes} ${unit}` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} K${unit}`; };
  const avVerb = (method) => claudar.el('span', { class: `av-verb is-${String(method).toLowerCase()}` }, method);
  const avHeldOrdered = () => [...avPending].sort((a, b) => Number(b.sessionId === avFor) - Number(a.sessionId === avFor));
  const avAsk = (request) => request.catch(() => ({ ok: false }));
  const avPretty = (text) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };

  async function avSettle(id, route) {
    if (settlingIds.has(id)) return;
    settlingIds.add(id);
    avRefresh();
    const res = await avAsk(claudar.api.post(route, { id }));
    settlingIds.delete(id);
    if (!res.ok) claudar.toast('Claudar n’a pas pris le clic : réessaie.');
    else if (!res.data?.isDone) claudar.toast('Cet appel n’attend plus.');
    avRefresh();
  }

  function avHeldItem(h) {
    const disabled = settlingIds.has(h.id) || null;
    const isElsewhere = h.sessionId !== avFor;
    return claudar.el('div', { class: 'av-held' },
      claudar.el('div', { class: 'av-held-title' }, avVerb(h.method), claudar.el('span', { class: 'av-path' }, h.url)),
      claudar.el('div', { class: 'av-held-why muted' }, h.as ? `La session veut l’envoyer en tant que ${h.as}. Hors de localhost, l’appel attend ton clic.` : 'La session veut l’envoyer. Hors de localhost, l’appel attend ton clic.'),
      isElsewhere ? claudar.el('div', { class: 'av-held-other muted' }, 'Appel d’une autre session.', h.sessionId ? claudar.ui.button('Voir la session', { size: 'sm', onclick: () => claudar.show(h.sessionId) }) : '') : '',
      Object.keys(h.headers ?? {}).length ? claudar.el('div', {}, claudar.el('h5', {}, 'En-têtes'), avHeaders(h.headers)) : '',
      h.body ? claudar.el('div', {}, claudar.el('h5', {}, 'Corps'), claudar.el('pre', { class: 'sc-out av-raw', style: 'max-height:240px;overflow:auto' }, avPretty(h.body))) : claudar.el('p', { class: 'muted' }, 'Pas de corps.'),
      claudar.el('div', { class: 'av-held-actions' },
        claudar.ui.button('Envoyer', { tone: 'primary', size: 'sm', disabled, onclick: () => avSettle(h.id, '/approve') }),
        claudar.ui.button('Annuler', { size: 'sm', disabled, onclick: () => avSettle(h.id, '/cancel') })));
  }

  // Above the split, so that a narrow dock never clips what is to be read before the click.
  const avHeldBlock = () => claudar.el('div', { class: 'av-held-block', style: avPending.length ? 'flex:0 1 auto;min-height:0;max-height:70%;overflow:auto;padding:8px 8px 0' : 'flex:none' }, ...avHeldOrdered().map(avHeldItem));

  function avItem(c, slowestMs) {
    const isPicked = c.id === avPicked && !avEditor;
    const share = c.response && slowestMs ? Math.max(4, Math.round((c.response.ms / slowestMs) * 100)) : 0;
    return claudar.el('button', { type: 'button', role: 'option', class: `av-item ${avStatusClass(c)}${isPicked ? ' is-picked' : ''}${c.id === avFresh ? ' is-fresh' : ''}`, 'aria-selected': String(c.id === avPicked), title: `${c.method} ${c.url}`, onclick: () => { avPicked = c.id; avEditor = null; avPaint(); } },
      avVerb(c.method),
      claudar.el('span', { class: 'av-path' }, avPathOf(c.url)),
      claudar.el('span', { class: 'av-status' }, c.response ? String(c.response.status) : 'erreur'),
      claudar.el('span', { class: 'av-meta' },
        c.response ? claudar.el('span', {}, `${c.response.ms} ms`) : '',
        c.as ? claudar.el('span', { class: 'av-as' }, c.as) : '',
        c.by === 'developer' ? claudar.el('span', { class: 'av-as' }, 'toi') : '',
        claudar.el('span', { class: 'av-ago' }, claudar.relativeTime(c.at))),
      claudar.el('span', { class: 'av-latency', 'aria-hidden': 'true', style: `width:${share}%` }));
  }

  function avBody(text, isJson, key) {
    if (!text) return claudar.el('p', { class: 'muted' }, 'Corps vide.');
    if (isJson) { try { return claudar.jsonTree(JSON.parse(text), { key }); } catch {} }
    return claudar.el('pre', { class: 'sc-out av-raw' }, text);
  }

  const avHeaders = (headers) => claudar.el('dl', { class: 'av-headers' }, ...Object.entries(headers ?? {}).flatMap(([k, v]) => [claudar.el('dt', {}, k), claudar.el('dd', {}, String(v))]));

  function avDocPane(c) {
    const key = `${c.api}|${c.method}|${avPathOf(c.url)}`;
    const doc = avDocs.get(key);
    if (!doc) {
      avDocs.set(key, 'loading');
      avAsk(claudar.api.get(`/doc?method=${encodeURIComponent(c.method)}&path=${encodeURIComponent(c.url)}${c.api ? `&api=${encodeURIComponent(c.api)}` : ''}`)).then((res) => { avDocs.set(key, res.ok ? res.data : { error: true }); avPaint(); });
      return claudar.el('p', { class: 'muted' }, 'Chargement de la doc…');
    }
    if (doc === 'loading') return claudar.el('p', { class: 'muted' }, 'Chargement de la doc…');
    if (doc.error) return claudar.el('p', { class: 'muted' }, 'La doc n’a pas pu être lue.');
    if (doc.missing) {
      return claudar.el('div', { class: 'av-doc' }, claudar.el('p', {}, 'Pas de document OpenAPI pour cette API.'),
        doc.hint ? claudar.el('div', { class: 'av-hint' }, claudar.el('code', {}, doc.hint), claudar.ui.button('Copier', { size: 'sm', onclick: () => navigator.clipboard?.writeText(doc.hint).then(() => claudar.toast('Commande copiée.')) })) : '');
    }
    if (!doc.sheet) return claudar.el('p', { class: 'muted' }, 'Cet endpoint n’est pas dans le document OpenAPI.');
    const s = doc.sheet;
    const body = s.requestBody?.content?.['application/json']?.schema;
    return claudar.el('div', { class: 'av-doc' },
      claudar.el('div', { class: 'av-doc-head' }, claudar.el('b', {}, `${s.method} ${s.path}`), s.summary ? claudar.el('span', {}, s.summary) : ''),
      s.description && s.description !== s.summary ? claudar.el('p', { class: 'muted' }, s.description) : '',
      s.parameters.length ? claudar.el('div', {}, claudar.el('h5', {}, 'Paramètres'), claudar.el('ul', { class: 'av-params' }, ...s.parameters.map((p) => claudar.el('li', {}, claudar.el('code', {}, p.name), ` ${p.in}${p.required ? ', requis' : ''}${p.schema?.type ? `, ${p.schema.type}` : ''}`, p.description ? claudar.el('span', { class: 'muted' }, ` : ${p.description}`) : '')))) : '',
      body ? claudar.el('div', {}, claudar.el('h5', {}, 'Corps'), claudar.jsonTree(body, { depthOpen: 3 })) : '',
      claudar.el('h5', {}, 'Réponses'),
      claudar.el('ul', { class: 'av-params' }, ...Object.entries(s.responses).map(([code, r]) => claudar.el('li', {}, claudar.el('code', {}, code), ` ${r.description ?? ''}`))));
  }

  function avCopy(text, done) {
    navigator.clipboard?.writeText(text).then(() => claudar.toast(done));
  }

  function avHero(c) {
    const r = c.response;
    const fact = (label, value) => claudar.el('div', { class: 'av-fact' }, claudar.el('dt', {}, label), claudar.el('dd', {}, value));
    return claudar.el('header', { class: `av-hero ${avStatusClass(c)}` },
      claudar.el('div', { class: 'av-verdict' }, claudar.el('b', { class: 'av-code' }, r ? String(r.status) : '✕'), claudar.el('span', { class: 'av-reason' }, r ? r.statusText ?? '' : 'Pas de réponse')),
      claudar.el('div', { class: 'av-request' }, avVerb(c.method), claudar.el('span', { class: 'av-path' }, avPathOf(c.url))),
      claudar.el('dl', { class: 'av-facts' },
        r ? fact('Durée', `${r.ms} ms`) : '',
        r ? fact('Taille', avSizeOf(r.size) + (r.isCut ? ' (coupé)' : '')) : '',
        fact('En tant que', c.as ?? 'personne'),
        fact('Serveur', avHostOf(c.url))));
  }

  function avCallPane(c) {
    const tabs = [['response', 'Réponse'], ['request', 'Requête'], ['doc', 'Doc']];
    let content;
    if (avTab === 'request') content = claudar.el('div', {}, claudar.el('div', { class: 'av-url' }, c.url), avHeaders(c.request?.headers), c.request?.body ? avBody(c.request.body, true, `${c.id}:request`) : claudar.el('p', { class: 'muted' }, 'Pas de corps.'));
    else if (avTab === 'doc') content = avDocPane(c);
    else if (c.error) content = claudar.el('p', { class: 'av-error' }, c.error);
    else content = claudar.el('div', {},
      avBody(c.response.body, c.response.isJson, c.id),
      claudar.el('details', { class: 'av-resp-headers' }, claudar.el('summary', {}, 'En-têtes'), avHeaders(c.response.headers)));
    return claudar.el('div', { class: 'sc-pane av-pane', 'data-key': c.id },
      avHero(c),
      claudar.el('div', { class: 'av-bar' },
        claudar.ui.segmented({ isTabs: true, class: 'av-tabs', value: avTab, options: tabs.map(([key, text]) => ({ key, text })), onPick: (key) => { avTab = key; avPaint(); } }),
        claudar.el('div', { class: 'av-tools' },
          c.response?.body ? claudar.ui.button('Copier', { size: 'sm', onclick: () => avCopy(c.response.body, 'Réponse copiée.') }) : '',
          claudar.ui.button('Modifier et rejouer', { size: 'sm', tone: 'primary', onclick: () => avOpenEditor(c) }))),
      content);
  }

  function avOpenEditor(c) {
    const kept = Object.entries(c?.request?.own ?? c?.request?.headers ?? {});
    avEditor = c
      ? { api: c.api, method: c.method, url: c.url, as: c.as ?? '', headers: kept.filter(([, v]) => v !== AV_MASK).map(([k, v]) => `${k}: ${v}`).join('\n'), dropped: kept.filter(([, v]) => v === AV_MASK).map(([k]) => k), body: c.request?.body ? avPretty(c.request.body) : '' }
      : { api: null, method: 'GET', url: '', as: '', headers: '', dropped: [], body: '' };
    const editor = avEditor;
    editor.names = null;
    avAsk(claudar.api.get(`/identities${editor.api ? `?api=${encodeURIComponent(editor.api)}` : ''}`)).then((res) => {
      if (avEditor !== editor) return;
      editor.names = res.ok ? res.data.names : [];
      editor.namesError = res.ok ? null : res.data?.message ?? 'Claudar ne répond pas.';
      editor.api ??= res.ok ? res.data.api : null;
      avPaint();
    });
    avPaint();
  }

  function avEditorPane() {
    const e = avEditor;
    const found = claudar.el('div', { class: 'av-found' });
    const search = claudar.el('input', { type: 'search', class: 'av-search', placeholder: 'Chercher un endpoint dans la doc OpenAPI', oninput: async (ev) => {
      const q = ev.target.value.trim();
      if (q.length < 2) return found.replaceChildren();
      const res = await avAsk(claudar.api.get(`/find?q=${encodeURIComponent(q)}${e.api ? `&api=${encodeURIComponent(e.api)}` : ''}`));
      if (!res.ok) return found.replaceChildren(claudar.el('p', { class: 'muted' }, 'Recherche impossible.'));
      if (res.data.missing) return found.replaceChildren(claudar.ui.empty('Pas de document OpenAPI.', { action: res.data.hint ? claudar.el('code', {}, ` ${res.data.hint}`) : '' }));
      found.replaceChildren(...res.data.found.map((f) => claudar.el('button', { type: 'button', class: 'av-found-item', onclick: () => { e.method = f.method; e.url = f.path; found.replaceChildren(); avPaint(); } }, avVerb(f.method), claudar.el('span', { class: 'av-path' }, f.path), f.summary ? claudar.el('span', { class: 'muted' }, f.summary) : '')));
    } });
    const method = claudar.el('select', { class: 'av-method-pick', onchange: (ev) => { e.method = ev.target.value; } }, ...AV_METHODS.map((m) => claudar.el('option', { value: m, selected: m === e.method || null }, m)));
    const url = claudar.el('input', { class: 'av-url-input', value: e.url, placeholder: '/items ou une URL complète', oninput: (ev) => { e.url = ev.target.value; } });
    const as = claudar.el('select', { onchange: (ev) => { e.as = ev.target.value; } },
      ...(e.names ?? []).map((n) => claudar.el('option', { value: n, selected: n === e.as || null }, n)),
      ...(e.names && !e.names.length ? [claudar.el('option', { value: '' }, 'sans identité')] : []));
    const headers = claudar.el('textarea', { rows: 2, placeholder: 'En-têtes, un par ligne : Nom: valeur', oninput: (ev) => { e.headers = ev.target.value; } }, e.headers);
    const body = claudar.el('textarea', { rows: 8, class: 'av-body-input', placeholder: 'Corps JSON', oninput: (ev) => { e.body = ev.target.value; } }, e.body);
    const send = async () => {
      if (e.isSending) return;
      const unfilled = e.url.split(/[?#]/)[0].match(/\{[^/{}]+\}/)?.[0];
      if (unfilled) return claudar.toast(`Remplace ${unfilled} dans le chemin avant d’envoyer.`);
      const hdrs = Object.fromEntries(e.headers.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]).filter(([k]) => k));
      let parsed = null;
      if (e.body.trim()) { try { parsed = JSON.parse(e.body); } catch { parsed = e.body; } }
      e.isSending = true;
      for (const button of avNode.querySelectorAll('.av-send')) button.disabled = true;
      const res = await avAsk(claudar.api.post('/send', { sessionId: avFor, api: e.api, method: e.method, target: e.url, body: parsed, headers: hdrs, as: e.as || null, by: 'developer' }));
      e.isSending = false;
      for (const button of avNode?.querySelectorAll('.av-send') ?? []) button.disabled = false;
      if (!res.ok || res.data?.status === 'refused') return claudar.toast(res.data?.why ?? 'Envoi refusé.');
      if (avEditor !== e) return;
      avEditor = null;
      avPicked = res.data.call?.id ?? avPicked;
      avTab = 'response';
      avPaint();
    };
    return claudar.el('div', { class: 'sc-pane av-pane av-editor', 'data-key': 'editor' },
      claudar.el('div', { class: 'av-bar' }, claudar.el('b', {}, 'Nouvel appel'), claudar.ui.button('Fermer', { size: 'sm', onclick: () => { avEditor = null; avPaint(); } })),
      search, found,
      claudar.el('div', { class: 'av-address' }, method, url, claudar.ui.button('Envoyer', { tone: 'primary', size: 'sm', class: 'av-send', disabled: e.isSending || null, onclick: send })),
      claudar.el('label', { class: 'av-field' }, 'En tant que', e.names ? as : claudar.el('span', { class: 'muted' }, 'chargement…')),
      e.namesError ? claudar.el('p', { class: 'av-error' }, `Identités illisibles : ${e.namesError}`) : '',
      claudar.el('label', { class: 'av-field' }, 'En-têtes', headers),
      e.dropped.length ? claudar.el('p', { class: 'muted' }, `En-têtes secrets non repris : ${e.dropped.join(', ')}. « En tant que » remet ceux de l’identité, ajoute les autres à la main.`) : '',
      claudar.el('label', { class: 'av-field' }, 'Corps', body));
  }

  function avBlank() {
    const command = 'claudar-api send GET http://localhost:3000/';
    return claudar.el('div', { class: 'av-blank' },
      claudar.el('div', { class: 'av-blank-verbs', 'aria-hidden': 'true' }, ...AV_METHODS.map(avVerb)),
      claudar.ui.empty('Aucun appel. La session en envoie avec claudar-api, ou commence le tien avec « Nouvel appel ».'),
      claudar.el('div', { class: 'av-hint' }, claudar.el('code', {}, command), claudar.ui.button('Copier', { size: 'sm', onclick: () => avCopy(command, 'Commande copiée.') })),
      claudar.ui.button('+ Nouvel appel', { tone: 'primary', onclick: () => avOpenEditor(null) }));
  }

  function avRefresh() {
    claudar.setBadge(avPending.length);
    if (avFor) avPaint();
    else claudar.rerender();
  }

  function avFailed() {
    return claudar.el('div', { class: 'av-blank' },
      claudar.ui.empty('Les appels n’ont pas pu être lus.'),
      claudar.ui.button('Réessayer', { size: 'sm', onclick: () => { hasLoadFailed = false; avNode.replaceChildren(claudar.skeleton({ count: 2, label: 'Chargement des appels' })); avLoad(); } }));
  }

  function avPaint() {
    if (!avNode) return;
    claudar.setBadge(avPending.length);
    if (hasLoadFailed) return avNode.replaceChildren(avHeldBlock(), avFailed());
    const calls = avCalls ?? [];
    if (!calls.some((c) => c.id === avPicked)) avPicked = calls[0]?.id ?? null;
    const picked = calls.find((c) => c.id === avPicked);
    const held = avHeldBlock();
    const slowestMs = Math.max(0, ...calls.map((c) => c.response?.ms ?? 0));
    claudar.ui.pager.reveal('api', calls, (c) => c.id === avPicked);
    const list = claudar.el('div', { class: 'sc-list av-list', role: 'listbox', 'aria-label': 'Appels' },
      claudar.ui.button('+ Nouvel appel', { size: 'sm', class: 'av-new', onclick: () => avOpenEditor(null) }),
      ...claudar.ui.pager(calls, { key: 'api', render: (c) => avItem(c, slowestMs) }));
    avFresh = null;
    const isBlank = !calls.length && !avEditor;
    const pane = avEditor ? avEditorPane() : picked ? avCallPane(picked) : claudar.el('div', { class: 'sc-pane' });
    const oldList = avNode.querySelector('.sc-list');
    const listScroll = oldList?.scrollTop ?? 0;
    const oldPane = avNode.querySelector('.sc-pane');
    const paneScroll = oldPane && oldPane.dataset.key === pane.dataset.key ? oldPane.scrollTop : 0;
    if (avEditor && oldPane?.dataset.key === 'editor' && avNode.contains(document.activeElement)) {
      avNode.querySelector('.av-held-block').replaceWith(held);
      oldList.replaceWith(list);
    } else {
      avNode.replaceChildren(held, isBlank ? avBlank() : claudar.el('div', { class: 'sc-split av-split' }, list, pane));
      pane.scrollTop = paneScroll;
    }
    list.scrollTop = listScroll;
  }

  async function avLoad() {
    const sessionId = avFor;
    const [calls, pending] = await Promise.all([avAsk(claudar.api.get(`/calls?sessionId=${encodeURIComponent(sessionId)}`)), avAsk(claudar.api.get('/pending'))]);
    if (pending.ok) avPending = pending.data;
    if (sessionId !== avFor) return;
    hasLoadFailed = !calls.ok;
    avCalls = calls.ok ? calls.data.calls : null;
    avPaint();
  }

  // Server events: a call stored, the held calls changed.
  function apiCallAdded({ sessionId, call }) {
    if (sessionId !== avFor || !avCalls) return;
    avCalls = [call, ...avCalls.filter((c) => c.id !== call.id)];
    if (call.by === 'developer' || !avEditor) avPicked = call.id;
    avFresh = call.id;
    avPaint();
  }
  function apiPendingChanged(list) {
    avPending = Array.isArray(list) ? list : [];
    avRefresh();
  }

  function apiAddon() {
    const sessionId = avSessionOf();
    if (sessionId !== avFor) { avFor = sessionId; avCalls = null; hasLoadFailed = false; avPicked = null; avEditor = null; avTab = 'response'; avNode = null; }
    if (!sessionId) return claudar.el('section', { class: 'addon addon-api', 'data-addon': 'api' }, ...avPending.map(avHeldItem), claudar.ui.empty('Choisis une session.', { class: 'addon-empty-state' }));
    if (!avNode) avNode = claudar.el('div', { class: 'sc-body' }, claudar.skeleton({ count: 2, label: 'Chargement des appels' }));
    if (avCalls || hasLoadFailed) avPaint();
    else avLoad();
    return claudar.el('section', { class: 'addon addon-api', 'data-addon': 'api' }, avNode);
  }

  claudar.on('apicalls', apiCallAdded);
  claudar.on('apicalls-pending', apiPendingChanged);
  // The badge counts the calls held before the tab was ever opened.
  avAsk(claudar.api.get('/pending')).then((res) => { if (res.ok && Array.isArray(res.data)) apiPendingChanged(res.data); });
  return { render: apiAddon };
}
