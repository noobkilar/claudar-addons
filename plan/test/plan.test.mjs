import { host } from '../../effects/test/host.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plansTouched, parsePlan, parseLedger, planKind, ledgerPathsOf, taskListOf, mergeLedger, planLinesReader } from '../plan.mjs';

const { createLineCache } = await import(host('server/linecache.mjs'));
const planLinesOf = planLinesReader(createLineCache);

const use = (name, input, at = '2026-12-09T10:00:00Z') => JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id: `t${Math.random()}`, name, input }] } });

test('plansTouched lists plans and specs the session read, edited or named in a command, newest first', () => {
  const lines = [
    use('Read', { file_path: '/r/docs/superpowers/specs/2026-12-01-a-design.md' }, '2026-12-09T09:00:00Z'),
    use('Read', { file_path: '/r/src/x.js' }),
    use('Bash', { command: 'spec-tracker show /r/docs/superpowers/plans/2026-12-02-b.md' }, '2026-12-09T10:00:00Z'),
    use('Edit', { file_path: '/r/docs/superpowers/specs/2026-12-01-a-design.md' }, '2026-12-09T11:00:00Z'),
    use('Read', { file_path: '/r/docs/superpowers/plans/archive/2026-01-01-old.md' }, '2026-12-09T08:00:00Z'),
  ];
  assert.deepEqual(plansTouched(lines).map((p) => [p.path, p.kind]), [
    ['/r/docs/superpowers/specs/2026-12-01-a-design.md', 'spec'],
    ['/r/docs/superpowers/plans/2026-12-02-b.md', 'plan'],
    ['/r/docs/superpowers/plans/archive/2026-01-01-old.md', 'plan'],
  ]);
});

const PLAN = `---
tickets: [ABC-1]
---
# Thing Implementation Plan

**Goal:** Build it.

### Task 1: Scaffold

- [x] **Step 1: Write the failing test**
- [ ] **Step 2: Run it.** Expected: FAIL.

### Task 2: Parser

- [ ] **Step 1: Do.**

## Notes

- [ ] check the docs
`;

test('parsePlan reads the title, the goal, each task with its steps, and loose checkboxes under their heading', () => {
  const p = parsePlan(PLAN);
  assert.equal(p.title, 'Thing Implementation Plan');
  assert.equal(p.goal, 'Build it.');
  assert.deepEqual(p.tickets, ['ABC-1']);
  assert.deepEqual(p.tasks.map((t) => [t.n, t.title, t.steps.length, t.checked]), [[1, 'Scaffold', 2, 1], [2, 'Parser', 1, 0]]);
  assert.equal(p.tasks[0].steps[0].text, 'Step 1: Write the failing test');
  assert.deepEqual([p.tasks[0].steps[1].text, p.tasks[0].steps[1].detail], ['Step 2: Run it', 'Expected: FAIL.']);
  assert.deepEqual(p.loose.map((g) => [g.heading, g.items.length]), [['Notes', 1]]);
});

const LEDGER = `# SDD ledger — plan: docs/superpowers/plans/2026-12-08-x.md
Pre-flight: no shared interfaces
Task 1: Ruling: inline fixtures — shorter — none
Task 1: complete (commits e298c5b..6b183f4, tests: node --test → ℹ pass 14 ℹ fail 0 )
Final: minor (deferred): rename foo
`;

test('parseLedger keeps the completed tasks with their commits and tests, and every ruling and final line', () => {
  const l = parseLedger(LEDGER, '/r/docs/superpowers/plans/2026-12-08-x.md');
  assert.deepEqual(l.complete, [{ n: 1, commits: 'e298c5b..6b183f4', tests: 'node --test → ℹ pass 14 ℹ fail 0' }]);
  assert.deepEqual(l.notes.map((n) => [n.task, n.kind]), [[1, 'ruling'], [null, 'final']]);
  assert.equal(parseLedger(LEDGER, '/r/docs/superpowers/plans/other.md'), null);
});

test('the three files of a plan folder have their own kind', () => {
  const dir = '/r/docs/superpowers/plans/2026-12-11-x';
  assert.deepEqual(['spec', 'plan', 'qa'].map((n) => planKind(`${dir}/${n}.md`)), ['spec', 'plan', 'qa']);
  assert.equal(planKind('/r/docs/superpowers/specs/2026-12-01-a-design.md'), 'spec');
  assert.equal(planKind('/r/docs/superpowers/plans/2026-12-02-b.md'), 'plan');
});

test('ledgerPathsOf is the SDD workspace of the plan in its repo', () => {
  assert.deepEqual(ledgerPathsOf('/r/docs/superpowers/plans/2026-12-08-x.md', '/r'), ['/r/.superpowers/sdd/2026-12-08-x/progress.md']);
});

test('the ledger of a plan.md is looked up under its basename, then suffixed by its folder', () => {
  assert.deepEqual(ledgerPathsOf('/r/docs/superpowers/plans/2026-12-11-x/plan.md', '/r'), [
    '/r/.superpowers/sdd/plan/progress.md',
    '/r/.superpowers/sdd/plan-2026-12-11-x/progress.md',
  ]);
});

test('parseLedger of a plan.md refuses a ledger headed by another folder, so the next path is tried', () => {
  const planPath = '/r/docs/superpowers/plans/2026-12-11-x/plan.md';
  const headed = (folder) => `# SDD ledger \u2014 plan: docs/superpowers/plans/${folder}/plan.md\n`;
  assert.equal(parseLedger(headed('2026-12-01-y'), planPath), null);
  assert.notEqual(parseLedger(headed('2026-12-11-x'), planPath), null);
});

test('mergeLedger marks a task done by the ledger even when its steps are unticked', () => {
  const m = mergeLedger(parsePlan(PLAN), { complete: [{ n: 2, commits: 'a..b', tests: 't' }], notes: [{ task: 2, kind: 'ruling', text: 'x' }] });
  assert.deepEqual(m.tasks.map((t) => [t.n, t.isDone, t.commits ?? null, t.notes.length]), [[1, false, null, 0], [2, true, 'a..b', 1]]);
  assert.equal(m.doneCount, 1);
});

test('taskListOf follows TodoWrite, and TaskCreate then TaskUpdate', () => {
  assert.deepEqual(taskListOf([use('TodoWrite', { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'in_progress', activeForm: 'Doing B' }] })]),
    [{ id: '1', text: 'A', status: 'completed' }, { id: '2', text: 'B', status: 'in_progress' }]);
  const created = (id, subject) => JSON.stringify({ type: 'user', toolUseResult: { task: { id, subject } } });
  const lines = [use('TaskCreate', { subject: 'X' }), created('7', 'X'), use('TaskCreate', { subject: 'Y' }), created('8', 'Y'), use('TaskUpdate', { taskId: '7', status: 'completed' })];
  assert.deepEqual(taskListOf(lines), [{ id: '7', text: 'X', status: 'completed' }, { id: '8', text: 'Y', status: 'pending' }]);
});

test('planLinesOf keeps the lines the plan and the task list are read from', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'plan-')), 't.jsonl');
  const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  writeFileSync(path, [use('Read', { file_path: '/r/docs/superpowers/plans/p.md' }), use('Read', { file_path: '/r/a.js' }), use('TodoWrite', { todos: [{ content: 'one' }] })].join('\n') + '\n');
  const lines = planLinesOf(path);
  assert.equal(lines.length, 2);
  assert.deepEqual(plansTouched(lines).map((p) => p.path), ['/r/docs/superpowers/plans/p.md']);
  assert.equal(taskListOf(lines)[0].text, 'one');
});
