import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Every status Claudar has seen for a thing (an MR, a ticket, a branch, a slot), kept on disk so
// a card can show when each change happened. Only what Claudar saw: a change between two looks
// is dated by the look that found it.
export function createStatusHistory({ file }) {
  const byKey = new Map();
  const add = ({ key, value, at }) => {
    const list = byKey.get(key) ?? [];
    if (list.some((o) => o.at === at && o.value === value)) return false;
    list.push({ at, value });
    list.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    byKey.set(key, list);
    return true;
  };
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      try { const o = JSON.parse(line); if (o?.key) add(o); } catch { /* a torn last line */ }
    }
  }
  return {
    record(key, value, at = new Date().toISOString()) {
      if (!key || value == null || value === '') return;
      const list = byKey.get(key) ?? [];
      const before = [...list].reverse().find((o) => String(o.at) <= String(at));
      if (before?.value === value && !list.some((o) => String(o.at) > String(at))) return;
      if (!add({ key, value, at })) return;
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, `${JSON.stringify({ key, value, at })}\n`);
    },
    changes(key) {
      const out = [];
      for (const o of byKey.get(key) ?? []) if (out.at(-1)?.value !== o.value) out.push(o);
      return out;
    },
  };
}
