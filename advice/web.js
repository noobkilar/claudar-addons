import { usageAdvice } from './web/lib.js';

export default function register(claudar) {
  const { el } = claudar;
  const shell = (...body) => el('section', { class: 'addon addon-advice', 'data-addon': 'advice' }, ...body);
  const empty = (text) => claudar.ui.empty(text, { class: 'addon-empty-state' });

  return {
    live: true,
    render() {
      const view = claudar.view();
      if (!view?.usage) return shell(empty('Choisis une session.'));
      const u = view.usage;
      const limits = claudar.limits();
      const cache = limits?.cacheBySession?.[view.sessionId];
      const ctx = limits?.contextBySession?.[view.sessionId];
      const lines = usageAdvice({ contextPercent: ctx?.percent ?? (u.contextFill ?? 0) * 100, contextTokens: ctx?.used ?? u.contextTokens, days: (u.byDay ?? []).length, hitRatio: cache?.hitRatio ?? null, ttl: u.ttl, biggest: u.biggest ?? [] }, claudar.formatTokens);
      return shell(
        lines.length ? el('ul', { class: 'stats-advice' }, ...lines.map((a) => el('li', {}, a))) : empty('Rien à signaler : contexte léger, cache bien relu.'),
        el('p', { class: 'muted advice-foot' }, el('a', { href: '#', onclick: (e) => { e.preventDefault(); claudar.openSettings('autocompact'); } }, 'Autocompact : Réglages')));
    },
  };
}
