export const STATE_LABEL = { connected: 'connecté', failed: 'échec', pending: 'en attente', signin: 'à connecter' };

export const countConnected = (controls) => (controls?.connectors ?? []).filter((x) => x.state === 'connected').length;

// Active connectors first, then the sign-in-only ones, which are many and unusable.
export function splitConnectors(controls) {
  const list = controls?.connectors ?? [];
  return { active: list.filter((x) => x.state !== 'signin'), signin: list.filter((x) => x.state === 'signin') };
}
