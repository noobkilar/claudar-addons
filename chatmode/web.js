const STYLE = `
.chatmode-anchor { position: relative; }
.chatmode-pop[hidden] { display: none; }
.chatmode-pill { position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 34px; width: 34px; padding: 0; border: 1px solid var(--outline-variant); border-radius: 999px; background: var(--surface-container-low); color: var(--on-surface); font: 600 13px/1 var(--font-body); cursor: pointer; }
.chatmode-pill:hover { background: var(--surface-high); }
.chatmode-pill .vp-icon { width: 30px; height: 30px; display: grid; place-items: center; border-radius: 50%; background: var(--surface-high); color: var(--muted); }
.chatmode-pill[data-state="listening"] .vp-icon { background: var(--theme-ok, #3a9d5d); color: #fff; box-shadow: 0 0 0 calc(var(--level, 0%) / 12) rgb(58 157 93 / .35); transition: box-shadow .15s; }
.chatmode-pill[data-state="speaking"] .vp-icon { background: var(--tertiary); color: var(--on-tertiary); animation: vp-pulse 1.2s ease-in-out infinite; }
.chatmode-pill[data-state="muted"] .vp-icon { background: var(--error); color: #fff; }
.chatmode-pill[data-state="asking"] { border-color: var(--tertiary); }
.chatmode-pill[data-state="asking"] .vp-icon { background: var(--tertiary); color: var(--on-tertiary); animation: vp-pulse .8s ease-in-out infinite; }
.chatmode-pill .vp-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--theme-ok, #3a9d5d); }
@keyframes vp-pulse { 50% { transform: scale(1.12); } }
@media (prefers-reduced-motion: reduce) { .chatmode-pill .vp-icon { animation: none !important; } }
.chatmode-pop { position: absolute; top: calc(100% + 8px); right: 0; z-index: 90; width: 380px; max-height: min(640px, calc(100vh - 80px)); overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; border: 1px solid var(--outline-variant); border-radius: 16px; background: var(--background); box-shadow: 0 16px 40px rgb(0 0 0 / .3); }
.vpop-head { display: grid; grid-template-columns: auto 1fr auto; gap: 12px; align-items: center; }
.vpop-title { font-weight: 700; font-size: 15px; }
.vpop-orb { width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; background: var(--surface-high); color: var(--muted); }
.vpop-orb svg { width: 22px; height: 22px; }
.vpop-orb[data-state="listening"] { background: var(--theme-ok, #3a9d5d); color: #fff; box-shadow: 0 0 0 calc(var(--level, 0%) / 8) rgb(58 157 93 / .3); }
.vpop-orb[data-state="speaking"], .vpop-orb[data-state="asking"] { background: var(--tertiary); color: var(--on-tertiary); }
.vpop-orb[data-state="muted"] { background: var(--error); color: #fff; }
.vpop-switch { width: 46px; height: 26px; border-radius: 999px; border: 0; padding: 3px; background: var(--surface-high); cursor: pointer; }
.vpop-switch i { display: block; width: 20px; height: 20px; border-radius: 50%; background: var(--on-surface); transition: transform .15s; }
.vpop-switch.on { background: var(--tertiary); }
.vpop-switch.on i { transform: translateX(20px); background: var(--on-tertiary); }
.vpop-question { padding: 12px; border-radius: 12px; background: color-mix(in srgb, var(--tertiary) 14%, transparent); border: 1px solid var(--tertiary); display: flex; flex-direction: column; gap: 10px; font-weight: 600; }
.vpop-row { display: flex; gap: 8px; }
.vpop-warning { color: var(--error); font-weight: 600; }
.vpop-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.vpop-tile { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 12px; border: 1px solid var(--outline-variant); border-radius: 12px; background: var(--surface-container-low); color: var(--on-surface); font: 600 13px/1.2 var(--font-body); cursor: pointer; text-align: left; }
.vpop-tile:hover:not(:disabled) { background: var(--surface-high); }
.vpop-tile:disabled { opacity: .45; cursor: default; }
.vpop-tile.on { border-color: var(--error); }
.vpop-tile b { font-size: 18px; }
.vpop-speed { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.vpop-dict { display: flex; align-items: center; justify-content: space-between; }
.vpop-sub { font-weight: 700; font-size: 12.5px; margin-bottom: 6px; }
.vpop-turns ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.vpop-turns li { padding: 8px 10px; border-radius: 10px; background: var(--surface-container-low); font-size: 13px; }
.vpop-turns li .muted { font-size: 11.5px; margin-top: 2px; }
@media (max-width: 520px) { .chatmode-pop { position: fixed; left: 16px; right: 16px; width: auto; top: 60px; } }
`;

const MIC = 'M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1a7 7 0 0 0 6-6.9z';
const micSvg = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('fill', 'currentColor'); p.setAttribute('d', d); s.append(p); return s; };

function stateOf(chat) {
  if (!chat.isOn) return 'off';
  if (chat.question) return 'asking';
  if (chat.speaking) return 'speaking';
  if (chat.muted) return 'muted';
  return 'listening';
}

function voiceLabel(chat) {
  if (!chat?.isOn) return 'chatmode est éteint';
  if (chat.speaking) return 'chatmode parle';
  if (chat.muted) return 'chatmode est en sourdine';
  if (chat.state === 'transcribing') return 'chatmode transcrit';
  return 'chatmode écoute';
}
function dateOf(at) {
  const date = typeof at === 'number' ? new Date(at < 1e12 ? at * 1000 : at) : typeof at === 'string' ? new Date(at) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

export default function register(claudar) {
  const { el, api, toast, ui } = claudar;
  let voice = { chatmode: { isOn: false }, dictation: { state: 'off' }, turns: [] };
  let lastVoiceQuestion = null;
  const anchor = el('div', { class: 'chatmode-anchor' });
  const pill = el('button', { class: 'chatmode-pill', type: 'button', 'aria-haspopup': 'dialog', 'data-state': 'off', 'aria-label': 'chatmode' });
  const pop = el('div', { class: 'chatmode-pop', role: 'dialog', 'aria-label': 'chatmode', hidden: true });
  anchor.append(el('style', {}, STYLE), pill, pop);

  const ask = (request) => request.catch(() => ({ ok: false }));

  const control = async (action, fields) => {
    const res = await ask(api.post('/control', { action, ...fields }));
    if (!res.ok || !res.data?.ok) toast('chatmode ne répond pas.');
  };

  const launch = async () => {
    const res = await ask(api.post('/start'));
    if (!res.ok || !res.data?.ok) toast('Impossible de lancer chatmode.');
  };

  function draw() {
    const chat = voice.chatmode ?? { isOn: false };
    const dict = voice.dictation ?? { state: 'off' };
    const state = stateOf(chat);
    const level = Math.round(Math.min(1, chat.level ?? 0) * 100);

    pill.dataset.state = state;
    pill.style.setProperty('--level', `${level}%`);
    pill.setAttribute('aria-expanded', String(!pop.hidden));
    const said = { off: 'chatmode coupé', listening: 'chatmode écoute', muted: 'chatmode en sourdine', speaking: 'chatmode parle', asking: 'chatmode te pose une question' }[state];
    const label = `${said}${chat.isOn && chat.session ? ` · ${chat.session}` : ''}${dict.state === 'listening' ? " · dictée : j'écoute" : dict.state === 'transcribing' ? ' · dictée : je transcris' : ''}`;
    pill.setAttribute('aria-label', label);
    pill.title = label;
    pill.replaceChildren(
      el('span', { class: 'vp-icon' }, micSvg(MIC)),
      dict.state === 'listening' || dict.state === 'transcribing' ? el('span', { class: 'vp-dot' }) : '',
    );

    if (chat.question && chat.question !== lastVoiceQuestion) pop.hidden = false;
    lastVoiceQuestion = chat.question ?? null;

    const body = [];
    body.push(el('div', { class: 'vpop-head' },
      el('div', { class: 'vpop-orb', 'data-state': state, style: `--level:${level}%` }, micSvg(MIC)),
      el('div', {}, el('div', { class: 'vpop-title' }, voiceLabel(chat)), el('div', { class: 'muted' }, chat.isOn ? (chat.session ? `Parle à ${chat.session}` : 'Suit la session au premier plan dans herdr') : 'La conversation vocale avec tes sessions herdr')),
      el('button', { type: 'button', class: `vpop-switch${chat.isOn ? ' on' : ''}`, role: 'switch', 'aria-checked': String(chat.isOn), title: chat.isOn ? 'Éteindre chatmode' : 'Allumer chatmode', onclick: () => (chat.isOn ? control('quit') : launch()) }, el('i'))));

    if (chat.question) {
      body.push(el('div', { class: 'vpop-question' }, el('div', {}, chat.question), el('div', { class: 'vpop-row' },
        ui.button('Oui', { tone: 'primary', onclick: () => control('answer', { yes: true }) }),
        ui.button('Non', { onclick: () => control('answer', { yes: false }) }))));
    }
    if (chat.warning) body.push(el('div', { class: 'vpop-warning' }, chat.warning));

    if (chat.isOn) {
      body.push(el('div', { class: 'vpop-grid' },
        el('button', { type: 'button', class: `vpop-tile${chat.muted ? ' on' : ''}`, onclick: () => control(chat.muted ? 'unmute' : 'mute') }, el('b', {}, chat.muted ? '🔇' : '🎙'), chat.muted ? 'Rouvrir le micro' : 'Couper le micro'),
        el('button', { type: 'button', class: 'vpop-tile', disabled: !chat.speaking, onclick: () => control('stop_speaking') }, el('b', {}, '⏹'), 'Arrête de parler'),
        el('div', { class: 'vpop-speed' }, el('span', { class: 'muted' }, 'Débit de la voix'), el('div', { class: 'ui-row' },
          ui.button('− Plus lent', { size: 'sm', onclick: () => control('slower') }),
          ui.button('Plus vite +', { size: 'sm', onclick: () => control('faster') })))));
    }

    body.push(el('div', { class: 'vpop-dict' }, el('span', { class: 'muted' }, 'Dictée'), ui.chip({ listening: "j'écoute", transcribing: 'je transcris' }[dict.state] ?? 'en attente', { tone: dict.state === 'listening' ? 'ok' : 'neutral' })));

    const turns = voice.turns ?? [];
    body.push(el('div', { class: 'vpop-turns' }, el('div', { class: 'vpop-sub' }, `Derniers échanges (${turns.length})`),
      turns.length ? el('ol', {}, ...turns.slice(-8).reverse().map((t) => el('li', {},
        el('div', {}, t.transcript),
        el('div', { class: 'muted' }, [dateOf(t.at) ? claudar.relativeTime(dateOf(t.at).toISOString()) : '', t.decision ? `→ ${typeof t.decision === 'string' ? t.decision : JSON.stringify(t.decision)}` : ''].filter(Boolean).join('  '))))) : el('p', { class: 'muted' }, 'Rien encore.')));

    pop.replaceChildren(...body);
  }


  function wire() {
    pill.addEventListener('click', () => { pop.hidden = !pop.hidden; draw(); });
    document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target) && !pill.contains(e.target)) { pop.hidden = true; draw(); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopImmediatePropagation(); pop.hidden = true; draw(); } }, true);
  }

  const take = (state) => { voice = state; draw(); };
  ask(api.get('/state')).then((r) => take(r.ok ? r.data : { ...voice, chatmode: { isOn: false, warning: 'L’état de chatmode n’a pas pu être lu.' } }));
  claudar.on('voice', take);
  claudar.on('follow', ({ sessionId }) => claudar.show(sessionId));
  claudar.on('session', (session) => { if (session?.id) api.post('/select', { sessionId: session.id }); });
  wire();
  draw();

  return {
    topControl: () => anchor,
    render: () => el('section', { class: 'muted' }, 'Le bouton du micro est dans la barre du haut.'),
  };
}
