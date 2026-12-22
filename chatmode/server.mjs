import { createVoice } from './voice.mjs';

export function activate(claudar) {
  const voice = createVoice({ Tail: claudar.core.Tail, config: claudar.config });
  const sessionOfPane = (pane) => claudar.rows().find((r) => r.pane === pane)?.sessionId ?? null;
  const paneOfSession = (id) => claudar.rows().find((r) => r.sessionId === id)?.pane ?? null;
  let followedPane = null;
  voice.on('voice', (state) => {
    claudar.broadcast('voice', state);
    const pane = state.chatmode.isOn ? state.chatmode.pane : null;
    if (!pane || pane === followedPane) return;
    followedPane = pane;
    const sessionId = sessionOfPane(pane);
    if (sessionId) claudar.broadcast('follow', { sessionId });
  });
  voice.run();
  return {
    routes: {
      'GET /state': async () => ({ json: voice.state() }),
      'POST /control': async ({ body }) => {
        const { action, ...fields } = body ?? {};
        return { json: { ok: await voice.control(String(action ?? ''), fields) } };
      },
      'POST /start': async () => ({ json: { ok: await voice.start() } }),
      'POST /select': async ({ body }) => {
        const pane = paneOfSession(String(body?.sessionId ?? ''));
        const chat = voice.state().chatmode;
        if (!chat.isOn || !pane || chat.pane === pane) return { json: { ok: false } };
        return { json: { ok: await voice.control('switch', { pane }) } };
      },
    },
    stop: () => voice.stop(),
  };
}
