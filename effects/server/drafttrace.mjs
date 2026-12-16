import { watch, readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { localDraftEffect, objectOf, draftDeletionsOf, expandHome } from './effects.mjs';
import { groupOf, groupTitleOf } from './groups.mjs';
import { DRAFT_PATH, draftsWrittenBy } from './draftclaims.mjs';

// What happened to every claudar draft file, whoever wrote or removed it: the Write tool, a shell
// heredoc, `rm`, or Claudar's own « Mettre à jour » and bin. The transcript only sees the first.

const KIND_BY_DIR = { slack: 'slack_local', gmail: 'gmail_local', jira: 'jira_draft', github: 'ticket_draft', clickup: 'ticket_draft' };
const NEAR_MS = 10_000;
// The longest a shell call runs: a write issued earlier did not create this file.
const CALL_MAX_MS = 600_000;
const KEEP_MS = 30 * 86_400_000;

const dirOfPath = (path) => DRAFT_PATH.exec(path)?.[1] ?? null;
const kindOfPath = (path) => KIND_BY_DIR[dirOfPath(path)] ?? null;
const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= NEAR_MS;

// `cat > <draft> <<'EOF' … EOF` writes the body; `rm [-f] <draft>` deletes it.
const unquoted = (word) => word.replace(/^(['"])(.*)\1$/, '$2');
const resolved = (cwd, path) => (path.startsWith('/') || !cwd ? path : `${cwd.replace(/\/+$/, '')}/${path}`);

// The directory `before` runs in: the call's own, moved by every `cd` ahead of the write.
const cwdBefore = (before, startCwd) => {
  let cwd = startCwd;
  for (const m of before.matchAll(/(?:^|[;&|(\n])\s*cd\s+([^\s;&|)]+)/g)) cwd = resolved(cwd, expandHome(unquoted(m[1])));
  return cwd;
};

export function draftWritesInBash(command, startCwd = null) {
  const out = [];
  const text = String(command ?? '');
  const heredoc = /(?:^|[\s;&|(])(?:cat|tee)?\s*>\s*(['"]?)(\S+?)\1\s*<<-?\s*(['"]?)(\w+)\3[^\n]*\n([\s\S]*?)\n\4(?=\s|$)/g;
  for (const m of text.matchAll(heredoc)) {
    const path = resolved(cwdBefore(text.slice(0, m.index), startCwd), expandHome(m[2]));
    if (DRAFT_PATH.test(path)) out.push({ path, event: 'written', content: `${m[5]}\n` });
  }
  for (const d of draftDeletionsOf(text, startCwd)) out.push({ path: d.file, event: 'deleted' });
  return out;
}

function mentionsOf(lines) {
  const out = [];
  for (const line of lines) {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) {
      if (c?.type !== 'tool_use') continue;
      const at = line.timestamp ?? null;
      if (c.name === 'Write' && DRAFT_PATH.test(c.input?.file_path ?? '')) out.push({ path: c.input.file_path, event: 'written', content: c.input.content, at, via: 'write' });
      if (c.name !== 'Bash') continue;
      const read = draftWritesInBash(c.input?.command, line.cwd ?? null);
      const bare = draftsWrittenBy(c, line.cwd ?? null).filter((path) => !read.some((m) => m.path === path));
      for (const m of [...read, ...bare.map((path) => ({ path, event: 'written' }))]) out.push({ ...m, at, via: 'bash' });
    }
  }
  return out;
}

function actionOf({ id, at, path, event, content }) {
  const base = { id, at, state: 'done' };
  const action = event === 'deleted' ? null : localDraftEffect(path, content ?? '', base);
  if (action) return action;
  const kind = kindOfPath(path);
  return { ...base, kind, title: null, text: '', link: null, ref: { file: path, ...(kind === 'ticket_draft' && { tracker: dirOfPath(path) }) } };
}

// The session whose own write created the file, among those made since `born` and up to `until`.
function creatorOf(claims, path, { born, until, after }) {
  const from = Math.max(born - CALL_MAX_MS, after);
  const made = claims.filter((c) => c.path === path && Date.parse(c.at) > from && Date.parse(c.at) <= until + NEAR_MS);
  return made.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]?.sessionId ?? null;
}

// Each journal entry's life: from the file's creation to its deletion.
function livesOf(journalled) {
  const open = new Map();
  const deletedAt = new Map();
  return journalled.map((entry) => {
    const at = Date.parse(entry.at);
    const life = open.get(entry.path) ?? { born: at, until: at, after: deletedAt.get(entry.path) ?? -Infinity };
    life.until = at;
    if (entry.event === 'deleted') { open.delete(entry.path); deletedAt.set(entry.path, at); } else open.set(entry.path, life);
    return life;
  });
}

const isSameVersion = (onDisk, draft) => onDisk.text === draft.text && Object.entries(onDisk.ref).every(([key, value]) => JSON.stringify(draft.ref[key]) === JSON.stringify(value));

export function createDraftTrace({ dir, journal, now = () => new Date(), attribute = () => null, claims = () => [] }) {
  // The last event per file, shared by record() and the watcher: Claudar's own write is journalled
  // once, with its session, and the watcher then sees nothing new.
  const last = new Map();
  const entries = () => {
    if (!existsSync(journal)) return [];
    return readFileSync(journal, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  };
  const record = ({ path, event, content, sessionId, isAmbiguous, at = now().toISOString() }) => {
    const entry = { at, path, event, ...(event !== 'deleted' ? { content } : {}), ...(sessionId ? { sessionId } : {}), ...(isAmbiguous ? { isAmbiguous } : {}) };
    appendFileSync(journal, `${JSON.stringify(entry)}\n`);
    const prev = last.get(path);
    last.set(path, { ...entry, bornAt: prev && prev.event !== 'deleted' ? prev.bornAt ?? prev.at : entry.at });
    return entry;
  };

  // A version of an open draft the watcher never saw (Claudar was down, an event was lost) is
  // journalled when the draft is read, so the card never shows, or sends, an older text.
  const catchUp = (drafts, sessionId) => drafts.filter((draft) => {
    const path = draft.ref?.file;
    if (!DRAFT_PATH.test(path ?? '') || !existsSync(path)) return false;
    const content = readFileSync(path, 'utf8');
    const onDisk = localDraftEffect(path, content, {});
    if (!onDisk || isSameVersion(onDisk, draft)) return false;
    const at = new Date(Math.max(statSync(path).mtimeMs, Date.parse(draft.at) + 1 || 0)).toISOString();
    record({ path, event: 'written', content, sessionId, isAmbiguous: draft.isUnsure, at });
    return true;
  }).length > 0;

  // Evidence first, then what the file already had, and only for a new file a guess.
  const ownerOf = (path, prev) => {
    const at = now().getTime();
    const before = entries().findLast((e) => e.path === path && e.event === 'deleted');
    const born = prev ? Date.parse(prev.bornAt ?? prev.at) : at;
    const creator = creatorOf(claims(), path, { born, until: at, after: before ? Date.parse(before.at) : -Infinity });
    if (creator) return { sessionId: creator };
    if (prev) return { sessionId: prev.sessionId, isAmbiguous: prev.isAmbiguous };
    return attribute(path) ?? {};
  };

  // The journal's events and the Bash backfill, as actions of the sessions given, minus what the
  // transcript itself already turned into an action (a Write, a Bash `rm`).
  const eventsFor = (lines, sessionIds) => {
    const mentions = mentionsOf(lines);
    const journalled = entries();
    const found = [];
    const lives = livesOf(journalled);
    let claimed = null;
    journalled.forEach((entry, i) => {
      const mention = mentions.find((m) => m.path === entry.path && m.event === (entry.event === 'deleted' ? 'deleted' : 'written') && near(m.at, entry.at));
      const creator = mention ? null : creatorOf(claimed ??= claims(), entry.path, lives[i]);
      const isOwned = Boolean(mention) || sessionIds.includes(creator ?? entry.sessionId);
      // Claudar's own update within seconds of the Write is another version, not the same event.
      const isTheWrite = mention?.via === 'write' && entry.content === mention.content;
      if (!isOwned || isTheWrite || (mention && entry.event === 'deleted')) return;
      found.push({ id: `trace:${i}:${entry.path}`, ...entry, isUnsure: !mention && !creator && entry.isAmbiguous });
    });
    mentions.forEach((m, i) => {
      if (m.via !== 'bash' || m.event !== 'written' || m.content == null || journalled.some((e) => e.path === m.path && near(e.at, m.at))) return;
      found.push({ id: `backfill:${i}:${m.path}`, at: m.at, path: m.path, event: 'written', content: m.content });
    });
    found.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return found.map((f) => {
      const action = actionOf(f);
      const wasWritten = mentions.some((m) => m.path === f.path && m.event === 'written' && String(m.at) < String(f.at) && !near(m.at, f.at))
        || found.some((g) => g !== f && g.path === f.path && g.event !== 'deleted' && String(g.at) < String(f.at));
      if (f.isUnsure) action.isUnsure = true;
      action.verb = f.event === 'deleted' ? 'supprimé' : wasWritten ? 'réécrit' : 'brouillon';
      action.object = objectOf(action);
      action.group = groupOf(action);
      action.category = groupTitleOf(action.group);
      return action;
    });
  };

  // A draft's entries go 30 days after its last event, when that event deleted it.
  const prune = () => {
    const all = entries();
    const last = new Map();
    for (const e of all) last.set(e.path, e);
    const isSpent = (path) => last.get(path).event === 'deleted' && now() - Date.parse(last.get(path).at) > KEEP_MS;
    const kept = all.filter((e) => !isSpent(e.path));
    if (kept.length !== all.length) writeFileSync(journal, kept.map((e) => `${JSON.stringify(e)}\n`).join(''));
  };

  // The watcher is a convenience: when it cannot run (no drafts/ yet, inotify exhausted) or dies, the
  // Bash backfill still sees the drafts, and it tries again a minute later. One watcher per folder:
  // on Linux a recursive one follows each file's inode and goes deaf once a rename replaces it.
  const RETRY_MS = 60_000;
  let retry = null;
  const watchers = new Map();
  const timers = new Map();
  const stop = () => {
    clearTimeout(retry);
    retry = null;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
  const again = (err) => {
    process.emitWarning(`claudar drafts watcher stopped (${err.message}); retrying in a minute`);
    stop();
    retry = setTimeout(start, RETRY_MS);
    retry.unref?.();
  };
  const settle = (path) => {
    timers.delete(path);
    const prev = last.get(path);
    const isKnown = prev && prev.event !== 'deleted';
    if (!existsSync(path)) { if (isKnown) record({ path, event: 'deleted', sessionId: prev.sessionId, isAmbiguous: prev.isAmbiguous }); return; }
    const content = readFileSync(path, 'utf8');
    if (isKnown && prev.content === content) return;
    record({ path, event: isKnown ? 'written' : 'created', content, ...ownerOf(path, isKnown ? prev : null) });
  };
  const touched = (path) => {
    if (!DRAFT_PATH.test(path)) return;
    clearTimeout(timers.get(path));
    timers.set(path, setTimeout(() => settle(path), 40));
  };
  const watchFolder = (folder, onName) => {
    watchers.get(folder)?.close();
    const watcher = watch(folder, (type, name) => onName(type, String(name ?? '')));
    watcher.on('error', again);
    watchers.set(folder, watcher);
  };
  const watchDrafts = (folder) => watchFolder(folder, (_type, name) => touched(join(folder, name)));
  // A folder made after the start: the files already in it came before its watcher.
  const folderChanged = (name) => {
    const folder = join(dir, name);
    if (!Object.hasOwn(KIND_BY_DIR, name)) return;
    if (!existsSync(folder)) { watchers.get(folder)?.close(); watchers.delete(folder); return; }
    watchDrafts(folder);
    for (const file of readdirSync(folder)) touched(join(folder, file));
  };
  function start() {
    const all = entries();
    const lives = livesOf(all);
    all.forEach((e, i) => last.set(e.path, { ...e, bornAt: new Date(lives[i].born).toISOString() }));
    try {
      watchFolder(dir, (type, name) => { if (type === 'rename') { try { folderChanged(name); } catch (err) { again(err); } } });
      for (const name of Object.keys(KIND_BY_DIR)) if (existsSync(join(dir, name))) watchDrafts(join(dir, name));
    } catch (err) { again(err); }
  }

  return { start, stop, record, catchUp, eventsFor, prune, entries };
}
