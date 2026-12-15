import { use } from './web/core.js';
import { effectsAddon, effectsHeadControl, effectsMayHaveChanged, watchEffects } from './web/effects.js';

export default function register(claudar) {
  use(claudar);
  claudar.on('entries', ({ sessionId }) => effectsMayHaveChanged(sessionId));
  // A subagent shown as the main view gets its entries without an `entries` event.
  claudar.on('view', ({ viewId }) => effectsMayHaveChanged(viewId));
  watchEffects();
  return { render: effectsAddon, headControl: effectsHeadControl };
}
