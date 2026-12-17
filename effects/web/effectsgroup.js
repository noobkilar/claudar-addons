import { GROUPS } from './groups.js';

// « Regrouper »: one card per object, whose body is its history. An object is a draft until it is
// sent or deleted, a ticket, an MR, a worktree, an artifact, a repeated command.

import { FORGE_WORDS } from './core.js';

const byAt = (a, b) => String(a.at ?? '').localeCompare(String(b.at ?? ''));

// Objects newest last action first; inside one, its entries oldest first. An observed change joins
// an object the session acted on, never stands alone.
export function groupByObject(actions, observed) {
  const objects = new Map();
  // `actions` come newest first, as GET /effects sends them: reversed, two actions of the same second
  // keep the order they happened in.
  for (const a of [...actions].reverse().sort(byAt)) {
    if (!objects.has(a.object)) objects.set(a.object, { object: a.object, kind: a.kind, category: a.category, forge: a.forge, title: null, to: null, link: null, lastAt: a.at, entries: [] });
    const o = objects.get(a.object);
    o.entries.push({ id: a.id, at: a.at, verb: a.verb, state: a.state, kind: a.kind, isObserved: false });
    o.kind = a.kind;
    o.title = a.title ?? o.title;
    o.to = a.to || o.to;
    o.link = a.link ?? o.link;
    o.lastAt = a.at;
  }
  for (const c of [...observed].sort(byAt)) {
    const o = objects.get(c.object);
    if (!o) continue;
    o.entries.push({ id: `observed:${c.object}:${c.at}`, at: c.at, verb: c.value, state: 'done', kind: o.kind, isObserved: true });
    o.entries.sort(byAt);
    if (String(c.at) > String(o.lastAt)) o.lastAt = c.at;
  }
  return [...objects.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
}

export const filterByCategory = (items, hiddenCategories) => items.filter((i) => !hiddenCategories.includes(i.category));

// Grouped objects under their category, in the filter's order; a category it does not know comes last.
export function sectionsByCategory(objects, categoryTitles) {
  const rank = (title) => (categoryTitles.includes(title) ? categoryTitles.indexOf(title) : categoryTitles.length);
  const sections = new Map();
  for (const o of objects) {
    if (!sections.has(o.category)) sections.set(o.category, { title: o.category, items: [] });
    sections.get(o.category).items.push(o);
  }
  return [...sections.values()].sort((a, b) => rank(a.title) - rank(b.title));
}

export const forgeWordsOf = (forge) => FORGE_WORDS[forge] ?? null;

export const isInEffectGroup = (e, group) => e.group === group.key;

// A path holding a shell variable or a quote names nothing.
const folderOf = (path) => (path && !/[$"']/.test(path) ? path.split('/').filter(Boolean).pop() : null);

export const worktreeTitle = (e) => e.worktrees?.map((w) => w.name).join(', ') || (folderOf(e.ref?.path) ?? e.ticket?.key ?? e.ref?.path ?? e.title);

export const EFFECT_GROUPS = GROUPS.map((g) => ({ key: g.id, title: g.title, top: g.top }));

// What one hid on this page, else what the settings hide by default.
export const hiddenKeysOf = (remembered, defaults = []) => remembered ?? defaults;

export const shownActions = (list, hidden) => list.filter((e) => !hidden.includes(e.group));

// An open draft has one card, on its latest text: its earlier versions are not listed.
export const withoutEarlierDrafts = (list, latestIds, isDraft) => {
  const openObjects = new Set(list.filter((e) => latestIds.has(e.id)).map((e) => e.object));
  return list.filter((e) => latestIds.has(e.id) || !isDraft(e) || !openObjects.has(e.object));
};

// The browser remembers `cap` seen ids: an effect older than that many would stay unseen forever.
export const unseenOf = (list, seenIds, cap) => {
  const seen = new Set(seenIds);
  return new Set(list.slice(0, cap).map((e) => e.id).filter((id) => id && !seen.has(id)));
};

// A description is a few words: told by its accents and little words, the other language otherwise.
const FRENCH = /[àâçéèêëîïôûùœ]|(^|\s)(le|la|les|des|du|une?|et|pour|dans|sur|avec|au|aux|de)(\s|$)/i;
const ENGLISH = /(^|\s)(the|and|of|to|with|for|from|on|in|an?|then)(\s|$)/i;

export function needsTranslation(text, lang) {
  if (!/\S+\s+\S+/.test(String(text ?? ''))) return false;
  return lang === 'en' ? FRENCH.test(text) && !ENGLISH.test(text) : !FRENCH.test(text);
}

export function ruleNotice(verb, name, groupTitle) {
  if (verb === 'approve') return `Approuvé : « ${name} », rangé dans « Approuvées ».`;
  if (verb === 'hide') return `Caché : « ${name} ».`;
  return `« ${name} » classé dans « ${groupTitle} ».`;
}

export function ruleDestination(verb, group) {
  if (verb === 'hide') return { isRuleList: true };
  return { group: verb === 'approve' ? 'approved' : group };
}
