// Slack ids are never shown: the page gets names, and what the developer edits goes back to Slack's
// markup from the text the session wrote.

const SLACK_KINDS = new Set(['slack_local', 'slack_draft', 'slack_message']);
const WHOLE_ID = /^[UCDGW][A-Z0-9]{8,}$/;
const ID_IN_TEXT = /\b[UCDGW](?=[A-Z0-9]*\d)[A-Z0-9]{8,}\b/g;
const TOKEN = /<(?:@([UW][A-Z0-9]+)|#([CG][A-Z0-9]+)|!subteam\^([A-Z0-9]+))(?:\|([^>]*))?>/g;

const isChannelId = (id) => /^[CG]/.test(id ?? '');
const hashed = (name) => (name.startsWith('#') ? name : `#${name}`);

// One label per markup token, in order; two unknown people are told apart by a number.
function labelsOf(raw, nameOf) {
  const unknown = new Map();
  const unknownName = (id, word) => {
    if (!unknown.has(id)) unknown.set(id, [...unknown.keys()].filter((k) => k[0] === id[0]).length + 1);
    const n = unknown.get(id);
    return n > 1 ? `${word} ${n}` : word;
  };
  return [...String(raw ?? '').matchAll(TOKEN)].map((m) => {
    const [token, user, channel, team, inline] = m;
    const written = inline?.replace(/^[@#]/, '') || null;
    if (channel) return { token, label: hashed(nameOf(channel) ?? written ?? unknownName(channel, 'canal inconnu')) };
    if (team) return { token, label: `@${written ?? unknownName(team, 'équipe inconnue')}` };
    return { token, label: `@${nameOf(user) ?? written ?? unknownName(user, 'personne inconnue')}` };
  });
}

function readableText(raw, nameOf) {
  const labels = labelsOf(raw, nameOf);
  let i = 0;
  return String(raw ?? '').replace(TOKEN, () => labels[i++].label);
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function slackWritable(edited, raw, nameOf) {
  const tokensByLabel = new Map();
  for (const { label, token } of labelsOf(raw, nameOf)) tokensByLabel.set(label, [...(tokensByLabel.get(label) ?? []), token]);
  if (!tokensByLabel.size) return String(edited ?? '');
  const labels = [...tokensByLabel.keys()].sort((a, b) => b.length - a.length).map(escaped);
  const anyLabel = new RegExp(`(?:${labels.join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
  return String(edited ?? '').replace(anyLabel, (label) => {
    const tokens = tokensByLabel.get(label);
    return tokens.length > 1 ? tokens.shift() : tokens[0];
  });
}

function recipientOf({ to, toId }, nameOf) {
  if (WHOLE_ID.test(to ?? '')) {
    const name = nameOf(to);
    if (isChannelId(to)) return name ? hashed(name) : 'canal inconnu';
    return name ?? 'destinataire inconnu';
  }
  return to && isChannelId(toId) && to === nameOf(toId) ? hashed(to) : to;
}

function withoutIds(value, nameOf) {
  if (typeof value === 'string') {
    return value.replace(ID_IN_TEXT, (id) => {
      const name = nameOf(id);
      if (isChannelId(id)) return name ? hashed(name) : 'canal inconnu';
      return name ?? 'personne inconnue';
    });
  }
  if (Array.isArray(value)) return value.map((v) => withoutIds(v, nameOf));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutIds(v, nameOf)]));
  return value;
}

export function nameSlack(actions, nameOf) {
  for (const e of actions) {
    const isMessage = SLACK_KINDS.has(e.kind);
    if (!isMessage && !/Slack__/.test(e.call?.name ?? '')) continue;
    for (const field of ['title', 'why', 'detail', 'output']) if (e[field]) e[field] = withoutIds(e[field], nameOf);
    if (isMessage) {
      e.to = recipientOf(e, nameOf);
      e.rawText = e.text ?? '';
      e.text = readableText(e.rawText, nameOf);
    } else {
      e.text = withoutIds(e.text, nameOf);
      if (e.call.input) e.call = { ...e.call, input: withoutIds(e.call.input, nameOf) };
    }
  }
  return actions;
}
