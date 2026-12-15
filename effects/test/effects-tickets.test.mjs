import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import './effects-core.mjs';
await import(host('test/team-profile.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectsOf, draftPrompt, latestDraftIdsOf } from '../server/effects.mjs';
import { createDraftTrace } from '../server/drafttrace.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const D = '/h/.local/state/claudar/drafts';
let n = 0;
const write = (file_path, content) => ({ type: 'assistant', timestamp: `2026-12-09T10:00:${String(++n).padStart(2, '0')}Z`, message: { content: [{ type: 'tool_use', id: `t${n}`, name: 'Write', input: { file_path, content } }] } });
const bash = (command) => ({ type: 'assistant', timestamp: `2026-12-09T10:00:${String(++n).padStart(2, '0')}Z`, message: { content: [{ type: 'tool_use', id: `t${n}`, name: 'Bash', input: { command } }] } });
const draft = (tracker, head, body) => effectsOf([write(`${D}/${tracker}/x.md`, `---\n${head}\n---\n${body}`)])[0];

test('a GitHub comment on an issue or a pull request, and a new issue', () => {
  const onIssue = draft('github', 'repo: acme/api\nissue: 12', 'Fixed.\n');
  assert.deepEqual([onIssue.kind, onIssue.to, onIssue.title, onIssue.text, onIssue.link], ['ticket_draft', 'acme/api#12', 'Commentaire sur acme/api#12', 'Fixed.\n', 'https://github.com/acme/api/issues/12']);
  assert.deepEqual([onIssue.ref.tracker, onIssue.ref.isNew, onIssue.ref.issue, onIssue.ref.pr, onIssue.group, onIssue.verb], ['github', false, 12, null, 'seen/tickets', 'brouillon']);
  const onPr = draft('github', 'repo: acme/api\npr: 7', 'ok');
  assert.deepEqual([onPr.ref.pr, onPr.link], [7, 'https://github.com/acme/api/pull/7']);
  const fresh = draft('github', 'repo: acme/api', '# Export fails on empty rows\n\nSteps.\n');
  assert.deepEqual([fresh.ref.isNew, fresh.to, fresh.title, fresh.link], [true, 'acme/api', 'Export fails on empty rows', null]);
  assert.equal(draft('github', 'issue: 12', 'x')?.kind === 'ticket_draft', false, 'no repo, no draft');
  assert.equal(draft('github', 'repo: acme/api; rm -rf /', 'x')?.kind === 'ticket_draft', false);
});

test('a ClickUp comment or new task is named by its names, never its ids', () => {
  const comment = draft('clickup', 'task: Refonte du portail\ntask_id: 86abc12', 'fait');
  assert.deepEqual([comment.to, comment.ref.taskId, comment.ref.isNew], ['Refonte du portail', '86abc12', false]);
  const task = draft('clickup', 'list: Sprint 12\nlist_id: 9012', '# Ajouter le tri\n\nDétails');
  assert.deepEqual([task.to, task.title, task.ref.listId, task.ref.isNew], ['Sprint 12', 'Ajouter le tri', '9012', true]);
  assert.equal(draft('clickup', 'task_id: 86abc12', 'x')?.kind === 'ticket_draft', false);
});

test('a Jira file with a project header is a new ticket, a headerless KEY file stays a comment', () => {
  const fresh = draft('jira', 'project: ABC\ntype: Bug', '# Export en échec\n\nÉtapes');
  assert.deepEqual([fresh.kind, fresh.to, fresh.ref.type, fresh.title], ['ticket_draft', 'ABC', 'Bug', 'Export en échec']);
  const [comment] = effectsOf([write(`${D}/jira/ABC-12-note.md`, 'Livré.')]);
  assert.equal(comment.kind, 'jira_draft');
});

test('a ticket draft written twice then removed is one object, its latest version open until the rm', () => {
  const file = `${D}/github/x.md`;
  const lines = [write(file, '---\nrepo: a/b\nissue: 1\n---\nun'), write(file, '---\nrepo: a/b\nissue: 1\n---\ndeux')];
  const open = effectsOf(lines);
  assert.deepEqual(open.map((e) => e.verb), ['brouillon', 'réécrit']);
  assert.deepEqual(latestDraftIdsOf(open), [open[1].id]);
  const closed = effectsOf([...lines, bash(`rm '${file}'`)]);
  assert.deepEqual([closed.at(-1).kind, closed.at(-1).verb, closed.at(-1).ref.tracker, closed.at(-1).object], ['ticket_draft', 'supprimé', 'github', `draft:${file}`]);
  assert.deepEqual(latestDraftIdsOf(closed), []);
});

test('a ticket draft written by heredoc is traced', () => {
  const file = `${D}/clickup/x.md`;
  const trace = createDraftTrace({ dir: D, journal: join(mkdtempSync(join(tmpdir(), 'tickets-')), 'log.jsonl') });
  const [a] = trace.eventsFor([bash(`cat > ${file} <<'EOF'\n---\ntask: Portail\ntask_id: 1a\n---\nfait\nEOF`)], []);
  assert.deepEqual([a.kind, a.verb, a.to, a.text, a.ref.tracker], ['ticket_draft', 'brouillon', 'Portail', 'fait\n', 'clickup']);
});

test('publishing names how each tracker is written to, then removes the draft', () => {
  const send = (e, text = e.text) => draftPrompt(e, { action: 'send', text });
  const issue = send(draft('github', 'repo: acme/api\nissue: 12', 'Fixed.'));
  assert.match(issue, /gh issue comment 12 --repo acme\/api --body-file -/);
  assert.match(issue, /rm '.*drafts\/github\/x\.md'/);
  assert.ok(issue.includes('Fixed.'));
  assert.match(send(draft('github', 'repo: acme/api\npr: 7', 'ok')), /gh pr comment 7 --repo acme\/api/);
  assert.match(send(draft('github', 'repo: acme/api', '# T\n\nb')), /gh issue create --repo acme\/api/);
  assert.match(send(draft('clickup', 'task: Portail\ntask_id: 1a', 'ok')), /ClickUp[\s\S]*comment[\s\S]*1a/);
  assert.match(send(draft('clickup', 'list: Sprint\nlist_id: 9', '# T')), /ClickUp[\s\S]*Sprint[\s\S]*9/);
  assert.match(send(draft('jira', 'project: ABC\ntype: Bug', '# T\n\nb')), /createJiraIssue[\s\S]*ABC[\s\S]*Bug/);
});

test('a new ticket without its title line is not published, and a ticket draft is updated by Claudar', () => {
  const fresh = draft('github', 'repo: acme/api', '# T\n\nb');
  assert.throws(() => draftPrompt(fresh, { action: 'send', text: 'b' }), { code: 'no_title' });
  assert.throws(() => draftPrompt(fresh, { action: 'update', text: '# T2' }), { code: 'bad_action' });
});
