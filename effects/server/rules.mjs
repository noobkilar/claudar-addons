import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUP_IDS } from './groups.mjs';

// What the developer decided about a sort of effect, in every session: their own rules, over those
// shipped with Claudar in rules.json.

export const SHARED_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'rules.json');
const MATCH = /^(tool|cmd|path|file|session|machine|project|unknown|other|mr|jira|worktree|artifact|gmail|slack):.+/;
const VERBS = new Set(['approve', 'hide', 'move']);

const readJson = (file) => {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  } catch {
    return {};
  }
};
export const homeless = (text) => String(text ?? '').replace(new RegExp(`^((file|path):)?${homedir()}/`), (all, prefix) => `${prefix ?? ''}~/`);
// A folder rule ends with its slash and is never the home or the root.
const isFolder = (path) => path.endsWith('/') && !['~/', '/'].includes(path);
const isDraft = (action) => /_(draft|local)$/.test(action.kind);

// How narrowly a rule names the action, or null when it does not: this object, a command's first
// words, a folder, a program.
function widthOf(rule, action) {
  const { match } = rule;
  if (match === homeless(action.object)) return [4, match.length];
  if (match.startsWith('cmd:')) {
    const words = match.slice(4);
    return action.action === words || action.action?.startsWith(`${words} `) ? [3, match.length] : null;
  }
  if (match.startsWith('path:')) return action.kind === 'outside' && isFolder(match.slice(5)) && homeless(action.ref?.path).startsWith(match.slice(5)) ? [2, match.length] : null;
  return match === action.family ? [1, match.length] : null;
}

const narrower = (a, b) => a.width[0] - b.width[0] || a.width[1] - b.width[1] || Number(!a.rule.isShared) - Number(!b.rule.isShared);

export function createRules({ file, sharedFile = SHARED_FILE, now = () => new Date() }) {
  const own = () => readJson(file);
  const save = (data) => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // A file that does not parse reads as empty: keep it before writing over it.
    if (existsSync(file) && !Object.keys(readJson(file)).length) copyFileSync(file, `${file}.damaged`);
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  };
  const list = () => {
    const mine = (own().rules ?? []).map((r) => ({ ...r, isShared: false }));
    const taken = new Set(mine.map((r) => r.match));
    return [...(readJson(sharedFile).rules ?? []).filter((r) => !taken.has(r.match)).map((r) => ({ ...r, isShared: true })), ...mine];
  };
  const config = () => ({ hiddenGroups: own().hiddenGroups ?? readJson(sharedFile).hiddenGroups ?? [], isAdmin: own().isAdmin === true });
  return {
    list,
    config,
    own: () => own().rules ?? [],
    add(wanted) {
      const { match, do: verb, group = null, label } = wanted ?? {};
      if (!MATCH.test(String(match ?? '')) || !VERBS.has(verb) || (verb === 'move' && !GROUP_IDS.includes(group))) return false;
      const kept = homeless(match);
      if (kept.startsWith('path:') && !isFolder(kept.slice(5))) return false;
      const rule = { match: kept, do: verb, group: verb === 'move' ? group : null, label: String(label || kept).slice(0, 200), addedAt: now().toISOString() };
      save({ ...own(), rules: [...(own().rules ?? []).filter((r) => r.match !== kept), rule] });
      return true;
    },
    remove(match) {
      save({ ...own(), rules: (own().rules ?? []).filter((r) => r.match !== match) });
    },
    configure(wanted) {
      const { hiddenGroups, isAdmin } = wanted ?? {};
      const data = own();
      if (Array.isArray(hiddenGroups)) data.hiddenGroups = hiddenGroups.filter((id) => GROUP_IDS.includes(id));
      if (typeof isAdmin === 'boolean') data.isAdmin = isAdmin;
      save(data);
      return config();
    },
    // A draft waits on a gesture: no rule touches it.
    apply(actions) {
      const rules = list();
      const kept = actions.flatMap((action) => {
        if (isDraft(action)) return [action];
        const found = rules.map((rule) => ({ rule, width: widthOf(rule, action) })).filter((m) => m.width).sort(narrower).at(-1)?.rule;
        if (!found) return [action];
        // What cannot be taken back is hidden or approved only when the rule names that very one.
        if (action.isDanger && found.do !== 'move' && found.match !== homeless(action.object)) return [action];
        if (found.do === 'hide') return [];
        return [{ ...action, group: found.do === 'approve' ? 'approved' : found.group }];
      });
      return { kept, hidden: actions.length - kept.length };
    },
  };
}

// The choices a card offers, narrowest first.
export function scopesOf(action) {
  if (isDraft(action)) return [];
  const scopes = [{ match: homeless(action.object), label: 'Seulement ceci' }];
  const [program, next] = String(action.action ?? '').split(' ');
  // « Tout `$(…)` » would name whatever any substitution runs.
  if (program?.includes('$')) return scopes;
  if ((action.group === 'scripts' || action.group === 'review') && next && /^[\w.][\w./-]*$/.test(next)) scopes.push({ match: `cmd:${program} ${next}`, label: `${program} ${next}` });
  if (action.ref?.path && action.family?.startsWith('file:')) {
    const folder = `${homeless(dirname(action.ref.path))}/`.replace('//', '/');
    if (isFolder(folder) && folder !== `${homedir()}/`) scopes.push({ match: `path:${folder}`, label: folder });
  }
  if (action.family?.startsWith('tool:')) scopes.push({ match: action.family, label: action.family.slice(5) });
  return scopes;
}

// A published rule reaches other people, so only what cannot name anyone: a program, its subcommand,
// a script of a usual folder of a repository, a standard hidden folder of the home.
const SHAREABLE = [
  /^tool:(?!mcp__)[\w.-]+( [\w-]+)?$/,
  /^cmd:(node|python3|bash|sh) ((scripts|web|tests?|bin|addons)\/[\w./-]+|install\.sh)$/,
  /^cmd:(git|gh|glab|npm|systemctl|docker|herdr)( [a-z][a-z-]*){1,2}$/,
  /^path:~\/\.(cache|config|claude|local)\/$/,
];
export const shareable = (rules) => rules.filter((r) => SHAREABLE.some((re) => re.test(r.match)))
  .map((r) => ({ match: r.match, do: r.do, group: r.group ?? null, label: r.match.replace(/^\w+:/, '') }));
