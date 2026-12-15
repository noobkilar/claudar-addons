import { basename, dirname, join } from 'node:path';

// The superpowers plan or spec a session follows, its SDD ledger, and Claude's own
// task list. Every reader takes text or transcript lines, so the tests need no file.
const PLAN_PATH = /(\/[^\s'"`]*\/docs\/superpowers\/(?:plans|specs)\/[^\s'"`]+\.md)/g;

const FOLDER_KINDS = { 'spec.md': 'spec', 'plan.md': 'plan', 'qa.md': 'qa' };

export const planKind = (path) => FOLDER_KINDS[basename(path)] ?? (path.includes('/docs/superpowers/specs/') ? 'spec' : 'plan');

const toolUses = (line) => {
  let o;
  try { o = JSON.parse(line); } catch { return []; }
  const content = o?.message?.content;
  return Array.isArray(content) ? content.filter((c) => c?.type === 'tool_use').map((c) => ({ ...c, at: o.timestamp ?? null })) : [];
};

// The only lines plansTouched and taskListOf read.
const PLAN_LINE = /docs\/superpowers\/|TodoWrite|TaskCreate|TaskUpdate|"task"|Task #/;
// `createLineCache` is Claudar's own (`claudar.core`).
export const planLinesReader = (createLineCache) => createLineCache((line) => {
  const raw = JSON.stringify(line);
  return PLAN_LINE.test(raw) ? raw : undefined;
});

export function plansTouched(lines) {
  const seen = new Map();
  for (const line of lines) {
    if (!line.includes('docs/superpowers/')) continue;
    for (const use of toolUses(line)) {
      const text = [use.input?.file_path, use.input?.command, use.input?.args].filter((v) => typeof v === 'string').join(' ');
      for (const [path] of text.matchAll(PLAN_PATH)) {
        seen.set(path, { path, kind: planKind(path), at: use.at ?? seen.get(path)?.at ?? null });
      }
    }
  }
  return [...seen.values()].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

const CHECKBOX = /^\s*[-*] \[([ xX])\] (.*)$/;
const stripBold = (s) => s.replace(/\*\*/g, '').trim();

export function parsePlan(text) {
  const lines = text.split('\n');
  let body = 0;
  let tickets = [];
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      const m = lines.slice(1, end).join('\n').match(/tickets:\s*\[([^\]]*)\]/);
      if (m) tickets = m[1].split(',').map((t) => t.trim().replace(/['"]/g, '')).filter(Boolean);
      body = end + 1;
    }
  }
  let title = null;
  let goal = null;
  const tasks = [];
  const loose = [];
  let task = null;
  let heading = null;
  for (const line of lines.slice(body)) {
    const h1 = line.match(/^# (.+)/);
    if (h1 && !title) { title = h1[1].trim(); continue; }
    const g = line.match(/^\*\*Goal:\*\*\s*(.+)/);
    if (g && !goal) { goal = g[1].trim(); continue; }
    const t = line.match(/^#{2,4} Task (\d+)\s*[:.-]?\s*(.*)$/);
    if (t) { task = { n: Number(t[1]), title: t[2].trim(), steps: [], checked: 0 }; tasks.push(task); heading = null; continue; }
    const h = line.match(/^#{2,4} (.+)/);
    if (h) { task = null; heading = { heading: h[1].trim(), items: [] }; continue; }
    const c = line.match(CHECKBOX);
    if (!c) continue;
    const bold = c[2].match(/^\*\*(.+?)\*\*\s*(.*)$/);
    const item = bold
      ? { text: bold[1].trim().replace(/\.$/, ''), detail: bold[2].trim() || null, isChecked: c[1] !== ' ' }
      : { text: stripBold(c[2]).replace(/\.$/, ''), detail: null, isChecked: c[1] !== ' ' };
    if (task) { task.steps.push(item); if (item.isChecked) task.checked += 1; }
    else {
      if (!heading) heading = { heading: title ?? '', items: [] };
      if (!loose.includes(heading)) loose.push(heading);
      heading.items.push(item);
    }
  }
  return { title, goal, tickets, tasks, loose };
}

export function parseLedger(text, planPath) {
  const [first, ...rest] = text.split('\n');
  const named = first.match(/plan:\s*(\S+)/)?.[1];
  if (!named || !planPath.endsWith(named.replace(/^\.?\//, ''))) return null;
  const complete = [];
  const notes = [];
  for (const line of rest) {
    const done = line.match(/^Task (\d+): complete \(commits ([^,]+), tests: (.*?)\s*\)\s*$/);
    if (done) { complete.push({ n: Number(done[1]), commits: done[2].trim(), tests: done[3].trim() }); continue; }
    const ruling = line.match(/^Task (\d+): Ruling: (.*)$/);
    if (ruling) { notes.push({ task: Number(ruling[1]), kind: 'ruling', text: ruling[2] }); continue; }
    const fin = line.match(/^Final: (.*)$/);
    if (fin) notes.push({ task: null, kind: 'final', text: fin[1] });
  }
  return { complete, notes };
}

export function ledgerPathsOf(planPath, repoRoot) {
  const name = basename(planPath, '.md');
  const workspaces = basename(planPath) === 'plan.md' ? [name, `${name}-${basename(dirname(planPath))}`] : [name];
  return workspaces.map((w) => join(repoRoot, '.superpowers', 'sdd', w, 'progress.md'));
}

export function mergeLedger(plan, ledger) {
  const done = new Map((ledger?.complete ?? []).map((c) => [c.n, c]));
  const tasks = plan.tasks.map((t) => {
    const c = done.get(t.n);
    const isDone = Boolean(c) || (t.steps.length > 0 && t.checked === t.steps.length);
    return { ...t, isDone, ...(c ? { commits: c.commits, tests: c.tests } : {}), notes: (ledger?.notes ?? []).filter((n) => n.task === t.n) };
  });
  return { ...plan, tasks, doneCount: tasks.filter((t) => t.isDone).length, finals: (ledger?.notes ?? []).filter((n) => n.task === null), hasLedger: Boolean(ledger) };
}

// Claude's task list: the last TodoWrite wins; TaskCreate ids come from the result's task, or
// from its « Task #7 » text.
export function taskListOf(lines) {
  let todos = null;
  const tasks = new Map();
  const pending = new Map();
  for (const line of lines) {
    if (!/TodoWrite|TaskCreate|TaskUpdate|"task"|Task #/.test(line)) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    for (const c of o?.message?.content ?? []) {
      if (c?.type === 'tool_use' && c.name === 'TodoWrite') {
        todos = (c.input?.todos ?? []).map((t, i) => ({ id: String(i + 1), text: String(t.content ?? ''), status: t.status ?? 'pending' }));
      } else if (c?.type === 'tool_use' && c.name === 'TaskCreate') {
        pending.set('next', [...(pending.get('next') ?? []), String(c.input?.subject ?? c.input?.description ?? '')]);
      } else if (c?.type === 'tool_use' && c.name === 'TaskUpdate') {
        const t = tasks.get(String(c.input?.taskId ?? ''));
        if (t && c.input?.status) t.status = c.input.status;
        if (t && c.input?.subject) t.text = c.input.subject;
      } else if (c?.type === 'tool_result') {
        const text = typeof c.content === 'string' ? c.content : JSON.stringify(c.content ?? '');
        const id = text.match(/Task #(\d+)/)?.[1];
        if (id && pending.get('next')?.length && !o.toolUseResult?.task) tasks.set(id, { id, text: pending.get('next').shift(), status: 'pending' });
      }
    }
    const created = o?.toolUseResult?.task;
    if (created?.id && !tasks.has(String(created.id))) {
      const queue = pending.get('next') ?? [];
      tasks.set(String(created.id), { id: String(created.id), text: String(created.subject ?? queue[0] ?? ''), status: 'pending' });
      queue.shift();
    }
  }
  const list = [...tasks.values()].filter((t) => t.status !== 'deleted');
  return list.length ? list : (todos ?? []);
}
