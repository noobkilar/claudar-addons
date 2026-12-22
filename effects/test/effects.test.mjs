import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import './effects-core.mjs';
await import(host('test/team-profile.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectsOf, mrRefOf } from '../server/effects.mjs';

let n = 0;
const call = (name, input, result, { isError = false, at = `2026-12-09T10:00:${String(n).padStart(2, '0')}Z` } = {}) => {
  const id = `t${++n}`;
  const use = { type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id, name, input }] } };
  if (result === undefined) return [use];
  return [use, { type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: result }] } }];
};
const mcpText = (obj) => [{ type: 'text', text: JSON.stringify(obj) }];

test('a Slack draft: recipient, text, link, draft id', () => {
  const [e] = effectsOf(call('mcp__claude_ai_Slack__slack_send_message_draft', { channel_id: 'U1', message: 'salut Linus' },
    mcpText({ channel_link: 'https://acme.slack.com/archives/D06', draft_id: 'Dr0C', channel_info: { channel_id: 'D06', name: 'Linus', is_dm: true } })));
  assert.equal(e.kind, 'slack_draft');
  assert.equal(e.state, 'done');
  assert.equal(e.to, 'Linus');
  assert.equal(e.text, 'salut Linus');
  assert.equal(e.link, 'https://acme.slack.com/archives/D06');
  assert.equal(e.ref.draftId, 'Dr0C');
  assert.equal(e.ref.channelId, 'U1');
});

test('a Slack message sent links to the message', () => {
  const [e] = effectsOf(call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C1', message: 'prêt' }, mcpText({ message_link: 'https://acme.slack.com/archives/C1/p1' })));
  assert.equal(e.kind, 'slack_message');
  assert.equal(e.link, 'https://acme.slack.com/archives/C1/p1');
});

test('a Gmail draft: recipients, subject, its HTML kept as HTML, view link', () => {
  const [e] = effectsOf(call('mcp__claude_ai_Gmail__create_draft', { to: ['cab@acme.com'], cc: ['ada@acme.com'], subject: 'Début de la MEP', htmlBody: '<p>Chers collègues,</p><p>On commence.</p>' },
    JSON.stringify({ id: 'r-1', viewUrl: 'https://mail.google.com/mail/#compose=x' })));
  assert.equal(e.kind, 'gmail_draft');
  assert.equal(e.to, 'cab@acme.com, ada@acme.com');
  assert.equal(e.title, 'Début de la MEP');
  assert.equal(e.text, '<p>Chers collègues,</p><p>On commence.</p>');
  assert.equal(e.ref.isHtml, true);
  assert.equal(e.link, 'https://mail.google.com/mail/#compose=x');
  assert.equal(e.ref.draftId, 'r-1');
});

test('one Jira card per ticket, its actions in order, key taken from the creation result', () => {
  const lines = [
    ...call('mcp__claude_ai_Atlassian_MCP__createJiraIssue', { projectKey: 'ABC', summary: 'Minutes CI' }, JSON.stringify({ issues: { nodes: [{ key: 'ABC-9385', fields: { summary: 'Minutes CI' } }] } })),
    ...call('mcp__claude_ai_Atlassian_MCP__transitionJiraIssue', { issueIdOrKey: 'ABC-9385', transitionId: '21' }, JSON.stringify({ issues: { nodes: [{ key: 'ABC-9385', fields: { status: { name: 'In Development' } } }] } })),
    ...call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-9385', body: 'Livré.' }, '{}'),
  ];
  const effects = effectsOf(lines);
  assert.equal(effects.length, 3);
  const [e] = effects;
  assert.equal(e.kind, 'jira');
  assert.equal(e.ref.key, 'ABC-9385');
  assert.equal(e.title, 'Minutes CI');
  assert.equal(e.link, 'https://acme.atlassian.net/browse/ABC-9385');
  assert.deepEqual(effects.map((x) => x.verb), ['créé', 'déplacé', 'commenté']);
  assert.deepEqual(new Set(effects.map((x) => x.object)), new Set(['jira:ABC-9385']));
  assert.ok(effects.every((x) => x.category === 'Tickets'));
  assert.equal(effects[1].action.detail, 'In Development');
});

test('Bash: an MR opened, a worktree, a push; a plain command is no effect', () => {
  const lines = [
    ...call('Bash', { command: 'glab mr create --title "x" --reviewer a', description: 'Open the MR' }, 'Creating merge request\nhttps://gitlab.com/acme/product/api/-/merge_requests/5092\n'),
    ...call('Bash', { command: 'slots worktree api ABC-1234', description: 'Create the worktree' }, 'worktree ready: /home/s/work/acme/api-ABC-1234'),
    ...call('Bash', { command: 'git push -u origin stories/ABC-1', description: 'Push the branch' }, 'ok'),
    ...call('Bash', { command: 'git status', description: 'Status' }, 'clean'),
  ];
  const kinds = effectsOf(lines).map((e) => e.kind);
  assert.deepEqual(kinds, ['mr', 'worktree', 'machine']);
  const mr = effectsOf(lines)[0];
  assert.deepEqual(mr.ref, { project: 'acme/product/api', iid: 5092 });
  assert.equal(mr.link, 'https://gitlab.com/acme/product/api/-/merge_requests/5092');
});

test('pending, failed, non-JSON result, and other MCP writes', () => {
  const pending = effectsOf(call('mcp__claude_ai_Slack__slack_send_message_draft', { channel_id: 'U1', message: 'x' }));
  assert.equal(pending[0].state, 'pending');
  const failed = effectsOf(call('mcp__claude_ai_Gmail__create_draft', { to: ['a@b'], subject: 's', body: 'b' }, 'Error: quota', { isError: true }));
  assert.equal(failed[0].state, 'failed');
  const odd = effectsOf(call('mcp__claude_ai_Slack__slack_send_message_draft', { channel_id: 'U1', message: 'x' }, 'not json at all'));
  assert.equal(odd[0].state, 'done');
  assert.equal(odd[0].text, 'x');
  const other = effectsOf(call('mcp__claude_ai_Atlassian_MCP__createConfluenceContent', { title: 'Page' }, '{}'));
  assert.equal(other[0].kind, 'other');
  assert.deepEqual(other[0].call, { name: 'mcp__claude_ai_Atlassian_MCP__createConfluenceContent', input: { title: 'Page' } }, 'the call, for its Haiku sentence');
  assert.equal(effectsOf(call('mcp__claude_ai_Atlassian_MCP__getJiraIssue', { issueIdOrKey: 'ABC-1' }, '{}')).length, 0);
});

test('mrRefOf reads a GitLab MR URL', () => {
  assert.deepEqual(mrRefOf('https://gitlab.com/acme/review-board/-/merge_requests/12'), { project: 'acme/review-board', iid: 12 });
  assert.equal(mrRefOf('https://example.com'), null);
});

const worktreesOf = (command, output) => effectsOf(call('Bash', { command, description: 'Add' }, output)).filter((e) => e.kind === 'worktree');

test('a git worktree add that failed inside a successful command is no effect', () => {
  assert.deepEqual(worktreesOf('git worktree add -b b ../.worktrees/x-ABC-1 base; echo', "fatal: '../.worktrees/x-ABC-1' already exists"), []);
  assert.deepEqual(worktreesOf('git worktree add -b stories/ABC-1 ../w base; echo', "fatal: a branch named 'stories/ABC-1' already exists"), []);
  assert.deepEqual(worktreesOf('git worktree add -q ../w-$n base; echo', "fatal: '../w-6' already exists"), []);
});

test('the add that worked after a failed one is the only effect, with its own path', () => {
  const [e, ...rest] = worktreesOf(
    'git worktree add -b stories/ABC-1 /w/x-ABC-1 base; git worktree add /w/x-ABC-1-again stories/ABC-1',
    "fatal: a branch named 'stories/ABC-1' already exists",
  );
  assert.equal(rest.length, 0);
  assert.equal(e.action, 'git worktree add /w/x-ABC-1-again stories/ABC-1');
  assert.equal(e.ref.path, '/w/x-ABC-1-again');
});

test('a fatal about something else keeps the worktree', () => {
  assert.equal(worktreesOf('git worktree add -b b ../x-ABC-1 base; git rev-parse HEAD@{9}', "fatal: log for 'HEAD' only has 1 entries").length, 1);
});

test('a path printed by something else does not replace the one the command names', () => {
  const [e] = worktreesOf('git worktree add -b b ../x-ABC-1 base; cat notes', 'see /home/s/work/api-ABC-1234');
  assert.equal(e.ref.path, '../x-ABC-1');
});

test('a path with a variable is only completed by a printed path that starts like it', () => {
  const command = 'git worktree add ../x-ABC-$n base';
  assert.equal(worktreesOf(command, 'see /home/s/work/api-ABC-1234')[0].ref.path, '../x-ABC-$n');
  assert.equal(worktreesOf(command, 'ready: /home/s/x-ABC-12')[0].ref.path, '/home/s/x-ABC-12');
});

test('worktree path skips the branch option; repeated workstation commands collapse with a count', () => {
  const lines = [
    ...call('Bash', { command: 'git worktree add --no-track -b stories/ABC-1-x ../ai-maintainer-ABC-1 origin/main', description: 'Create worktree' }, 'Preparing worktree'),
    ...call('Bash', { command: 'systemctl --user restart claudar', description: 'Restart Claudar' }, ''),
    ...call('Bash', { command: 'systemctl --user restart claudar', description: 'Restart Claudar' }, ''),
  ];
  const [wt, machine, again, ...rest] = effectsOf(lines);
  assert.equal(wt.ref.path, '../ai-maintainer-ABC-1');
  assert.equal(wt.object, 'worktree:ABC-1');
  assert.equal(wt.verb, 'créé');
  assert.equal(machine.count, undefined, 'no count: each run is its own action');
  assert.equal(machine.object, again.object);
  assert.equal(machine.verb, 'systemctl');
  assert.equal(machine.category, 'Services et processus');
  assert.equal(rest.length, 0);
});

test('only what the command runs counts: not a heredoc body, not a quoted string, not a read', () => {
  const lines = [
    ...call('Bash', { command: "cat > t.mjs <<'EOF'\nglab mr create --title x\ngit push\nEOF\nnode t.mjs", description: 'Write a test' }, 'ok'),
    ...call('Bash', { command: 'echo "then run git push and glab mr create"', description: 'Say it' }, 'ok'),
    ...call('Bash', { command: 'systemctl --user status claudar; crontab -l | grep x', description: 'Read state' }, 'ok'),
    ...call('Bash', { command: 'git push --dry-run origin x', description: 'Dry run' }, 'ok'),
    ...call('Bash', { command: '(crontab -l; echo "25 8 * * * x") | crontab -', description: 'Add a cron line' }, ''),
  ];
  const effects = effectsOf(lines);
  assert.deepEqual(effects.filter((e) => e.kind === 'machine').map((e) => e.title), ['Add a cron line']);
  assert.deepEqual(effects.map((e) => e.kind).filter((k) => k !== 'machine'), ['outside', 'unknown'], 'the script written and run, not what its text says');
});

test('workstation effects collapse on the clause that acts, not the whole command line', () => {
  const lines = [
    ...call('Bash', { command: 'cd x; node web/build.mjs; systemctl --user restart claudar; sleep 2', description: 'Rebuild and restart' }, ''),
    ...call('Bash', { command: 'systemctl --user restart claudar && curl -s localhost', description: 'Restart and probe' }, ''),
  ];
  const effects = effectsOf(lines).filter((e) => e.kind === 'machine');
  assert.equal(effects.length, 2);
  assert.deepEqual(effects.map((e) => e.action), ['systemctl --user restart claudar', 'systemctl --user restart claudar']);
  assert.equal(effects[0].object, effects[1].object, 'same clause, same object');
  assert.deepEqual(effects.map((e) => e.title), ['Rebuild and restart', 'Restart and probe']);
});

import { draftPrompt } from '../server/effects.mjs';

const slack = { id: 's', kind: 'slack_draft', state: 'done', to: 'Linus', text: 'old', ref: { channelId: 'U1', draftId: 'Dr0C' } };
const gmail = { id: 'g', kind: 'gmail_draft', state: 'done', to: 'cab@acme.com', title: 'MEP', text: 'old', ref: { draftId: 'r-1' } };

test('draftPrompt: Slack send is an explicit order, with the exact text and the channel', () => {
  const p = draftPrompt(slack, { action: 'send', text: 'nouveau\ntexte' });
  assert.match(p, /slack_send_message\b/);
  assert.match(p, /U1/);
  assert.match(p, /explicit/i);
  assert.ok(p.includes('nouveau\ntexte'));
  assert.match(p, /Dr0C/);
});

test('draftPrompt: Slack update writes a new draft and says the old one stays', () => {
  const p = draftPrompt(slack, { action: 'update', text: 'nouveau' });
  assert.match(p, /slack_send_message_draft/);
  assert.match(p, /cannot replace|stays/i);
  assert.doesNotMatch(p, /slack_send_message\b(?!_draft)/);
});

test('draftPrompt: Gmail update and send name the draft id', () => {
  assert.match(draftPrompt(gmail, { action: 'update', text: 'x' }), /update_draft[\s\S]*r-1/);
  const send = draftPrompt(gmail, { action: 'send', text: 'x' });
  assert.match(send, /send_message/);
  assert.match(send, /delete_draft[\s\S]*r-1|r-1[\s\S]*delete_draft/);
});

test('draftPrompt refuses what it cannot do', () => {
  assert.throws(() => draftPrompt(slack, { action: 'update', text: 'old' }), /unchanged/);
  assert.throws(() => draftPrompt(slack, { action: 'send', text: '   ' }), /empty/);
  assert.throws(() => draftPrompt({ ...slack, kind: 'jira' }, { action: 'send', text: 'x' }), /not a draft/);
  assert.throws(() => draftPrompt(slack, { action: 'delete', text: 'x' }), /action/);
});

test('the same worktree command collapses too, keyed on the clause', () => {
  const lines = [
    ...call('Bash', { command: 'W=../x-ABC-1; git worktree add "$W" origin/main', description: 'Add' }, ''),
    ...call('Bash', { command: 'git worktree add "$W" origin/main && cd "$W"', description: 'Add again' }, ''),
  ];
  const effects = effectsOf(lines);
  assert.equal(effects.length, 2);
  assert.equal(effects[0].object, 'worktree:ABC-1', 'the ticket named in the clause');
  assert.equal(effects[1].object, 'worktree:git worktree add "" origin/main', 'an unresolved path keys on the clause');
});

test('a Jira comment shows as plain text', () => {
  const [e] = effectsOf(call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-1', body: '<p><span data-type="mention">@Ken</span> voici</p>' }, '{}'));
  assert.equal(e.action.detail, '@Ken voici');
});

import { attachWorktreeState } from '../server/effects.mjs';

test('an artifact publish is its own kind, named, linked, its publishes collapsed', () => {
  const lines = [
    ...call('Artifact', { action: 'publish', url: 'https://claude.ai/artifact/abc', file_path: '/nope/page.html', label: 'v2' }, 'Publish refused', { isError: true }),
    ...call('Artifact', { action: 'publish', url: 'https://claude.ai/artifact/abc', file_path: '/nope/page.html' }, 'Published /nope/page.html at https://claude.ai/artifact/abc (Version 22)'),
    ...call('Artifact', { action: 'publish', file_path: '/nope/board.html' }, 'Published /nope/board.html at https://claude.ai/code/artifact/0f1e (Version 1)'),
    ...call('Artifact', { action: 'read', url: 'https://claude.ai/artifact/abc' }, 'ok'),
  ];
  const effects = effectsOf(lines, { titleOfFile: (p) => (p === '/nope/page.html' ? 'Backlog de Dev' : null) });
  assert.deepEqual(effects.map((e) => e.kind), ['artifact', 'artifact', 'artifact']);
  assert.equal(effects[1].title, 'Backlog de Dev');
  assert.equal(effects[1].link, 'https://claude.ai/artifact/abc');
  assert.deepEqual(effects.map((e) => e.state), ['failed', 'done', 'done']);
  assert.equal(effects[0].object, effects[1].object);
  assert.equal(effects[1].verb, 'publié');
  assert.equal(effects[2].title, 'board.html');
  assert.equal(effects[2].link, 'https://claude.ai/code/artifact/0f1e');
});

test('attachWorktreeState gives each worktree effect its name, branch, presence and slot ports', () => {
  const rows = [{ ticket: 'ABC-8714', slot: { index: 3, ports: { api: 8103, spa: 8107 }, containers: { running: 4, total: 4 } },
    worktrees: [{ repo: 'api', path: '/h/work/slots/worktrees/api-ABC-8714-duo', branch: 'stories/a', isPrunable: false }, { repo: 'spa', path: '/h/work/slots/ABC-8714/spa', branch: 'stories/b', isPrunable: false }] }];
  const effects = [
    { kind: 'worktree', command: 'slots worktree spa ABC-8714', action: 'slots worktree spa ABC-8714', ref: { path: null } },
    { kind: 'worktree', command: 'git worktree add ../ai-maintainer-ABC-1 origin/main', action: 'x', ref: { path: '../ai-maintainer-ABC-1' } },
  ];
  attachWorktreeState(effects, rows);
  assert.deepEqual(effects[0].worktrees, [{ name: 'ABC-8714/spa', repo: 'spa', branch: 'stories/b', path: '/h/work/slots/ABC-8714/spa', isPresent: true, isPrunable: false }]);
  assert.deepEqual(effects[0].slot, { index: 3, ports: { api: 8103, spa: 8107 }, running: 4, total: 4 });
  assert.deepEqual(effects[1].worktrees, [{ name: 'ai-maintainer-ABC-1', repo: null, branch: null, path: '../ai-maintainer-ABC-1', isPresent: false, isPrunable: false }]);
  assert.equal(effects[1].slot, null);
});

import { jiraDraftFile } from '../server/effects.mjs';

test('a Jira comment draft is a file under drafts/jira, its last write wins, a later comment on the ticket posts it', () => {
  const file = '/home/x/.local/state/claudar/drafts/jira/ABC-1234-reprise.md';
  assert.equal(jiraDraftFile(file), 'ABC-1234');
  assert.equal(jiraDraftFile('/home/x/notes/ABC-1234.md'), null);
  const lines = [
    ...call('Write', { file_path: file, content: 'Premier jet' }, 'ok'),
    ...call('Write', { file_path: file, content: 'Bonjour,\nle correctif est prêt.' }, 'ok'),
  ];
  const [first, d] = effectsOf(lines);
  assert.equal(first.text, 'Premier jet', 'each write keeps its own text');
  assert.deepEqual([first.verb, d.verb], ['brouillon', 'réécrit']);
  assert.equal(d.kind, 'jira_draft');
  assert.equal(d.to, 'ABC-1234');
  assert.equal(d.text, 'Bonjour,\nle correctif est prêt.');
  assert.equal(d.link, 'https://acme.atlassian.net/browse/ABC-1234');
  assert.equal(d.ref.file, file);
  assert.equal(d.object, `draft:${file}`);
  assert.equal(d.category, 'Tickets');
  const commented = effectsOf([...lines, ...call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-1234', commentBody: 'Bonjour' }, 'ok')]).at(-1);
  assert.equal(commented.object, 'jira:ABC-1234', 'a comment with no rm of the file is not tied to the draft');
  const published = effectsOf([...lines, ...call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-1234', commentBody: 'Bonjour' }, 'ok'),
    ...call('Bash', { command: `rm '${file}'`, description: 'Delete the draft' }, '')]);
  assert.deepEqual(published.slice(2).map((e) => [e.verb, e.object]), [['commenté', `draft:${file}`], ['supprimé', `draft:${file}`]]);
});

test('draftPrompt for a Jira draft posts the text on the ticket, then deletes the file', () => {
  const e = { kind: 'jira_draft', to: 'ABC-1234', text: 'a', ref: { key: 'ABC-1234', file: '/f/ABC-1234.md' } };
  const p = draftPrompt(e, { action: 'send', text: 'Bonjour' });
  assert.match(p, /addOrEditJiraIssueComment/);
  assert.match(p, /ABC-1234/);
  assert.match(p, /rm .*\/f\/ABC-1234\.md/);
  assert.match(p, /Bonjour/);
  assert.throws(() => draftPrompt(e, { action: 'update', text: 'b' }), { code: 'bad_action' });
});

test('a Jira card carries the last status the session saw, from a read or a transition', () => {
  const issue = (key, name, cat) => ({ key, fields: { summary: 'S', status: { name, statusCategory: { key: cat } } } });
  const lines = [
    ...call('mcp__claude_ai_Atlassian_MCP__createJiraIssue', { summary: 'S' }, mcpText(issue('ABC-9', 'New', 'new')), { at: '2026-12-09T10:00:01Z' }),
    ...call('mcp__claude_ai_Atlassian_MCP__searchJiraIssuesUsingJql', { jql: 'x' }, mcpText({ issues: { nodes: [issue('ABC-9', 'In Development', 'indeterminate'), issue('ABC-5', 'Done', 'done')] } }), { at: '2026-12-09T10:00:02Z' }),
  ];
  const [card] = effectsOf(lines);
  assert.deepEqual(card.status, { name: 'In Development', category: 'indeterminate', at: '2026-12-09T10:00:02Z' });
  const failed = effectsOf(call('mcp__claude_ai_Atlassian_MCP__getJiraIssue', { issueIdOrKey: 'ABC-5' }, 'boom', { isError: true }));
  assert.deepEqual(failed, []);
});

import { mergeWorktreeCards } from '../server/effects.mjs';

test('mergeWorktreeCards: one card per worktree, the commands as its steps, newest first', () => {
  const wt = (id, at, title, path, action) => ({ id, kind: 'worktree', at, title, action, state: 'done', count: 1, worktrees: path ? [{ name: 'n', path, isPresent: true }] : [], slot: null, ticket: { key: 'ABC-1' } });
  const effects = [
    wt('c', '2026-12-09T12:00:00Z', 'Push and remove', '/w/a', 'git worktree remove /w/a'),
    { id: 'j', kind: 'jira' },
    { ...wt('b', '2026-12-09T11:00:00Z', 'Create other', null, 'slots worktree x ABC-2'), ticket: { key: 'ABC-2' } },
    wt('a', '2026-12-08T10:00:00Z', 'Create', '/w/a', 'git worktree add /w/a'),
  ];
  const out = mergeWorktreeCards(effects);
  assert.deepEqual(out.map((e) => e.id), ['c', 'j', 'b']);
  assert.deepEqual(out[0].steps.map((s) => s.title), ['Push and remove', 'Create']);
  assert.equal(out[0].steps[1].at, '2026-12-08T10:00:00Z');
  assert.equal(out[2].steps.length, 1);
});

test('a slots worktree whose worktree is gone reads as that worktree, removed', () => {
  const effects = [{ kind: 'worktree', command: 'slots worktree ai-orchestrator ABC-9542 2>&1 | tail -5', action: 'slots worktree ai-orchestrator ABC-9542', ref: { path: null } }];
  attachWorktreeState(effects, []);
  assert.deepEqual(effects[0].worktrees, [{ name: 'ABC-9542/ai-orchestrator', repo: 'ai-orchestrator', branch: null, path: null, isPresent: false, isPrunable: false }]);
});

test('mergeWorktreeCards pairs the worktrees of one ticket on one card', () => {
  const wt = (id, at, path, name) => ({ id, kind: 'worktree', at, title: id, action: id, state: 'done', worktrees: [{ name, path, isPresent: Boolean(path) }], slot: null, ticket: { key: 'ABC-1' } });
  const out = mergeWorktreeCards([wt('b', '2026-12-09T12:00:00Z', '/w/a', 'a'), wt('a', '2026-12-09T13:00:00Z', null, 'ABC-1/orch'), wt('c', '2026-12-08T10:00:00Z', '/w/a', 'a')]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].worktrees.map((w) => w.name), ['a', 'ABC-1/orch']);
  assert.deepEqual(out[0].steps.map((s) => s.title), ['a', 'b', 'c']);
  assert.equal(out[0].at, '2026-12-09T13:00:00Z');
});

test('a commit message spanning lines is not executed: its words are not commands', () => {
  const command = 'git commit -q -m "[STORY] #ABC-1\n\nA\nslots worktree whose worktree is gone\ngit push origin main\n" && git log -1';
  assert.deepEqual(effectsOf(call('Bash', { command, description: 'Commit' }, 'ok')), []);
});

test('a draft sent later leaves one card: the sent message, under the draft recipient name', () => {
  const lines = [
    ...call('mcp__claude_ai_Slack__slack_send_message_draft', { channel_id: 'U06', message: 'v1' },
      mcpText({ draft_id: 'Dr0CQ', channel_info: { name: 'Ada' } })),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'U06', message: 'v2', draft_id: 'Dr0CQ' },
      mcpText({ message_link: 'https://acme.slack.com/archives/D1/p1' })),
  ];
  const out = effectsOf(lines);
  assert.deepEqual(out.map((e) => e.kind), ['slack_draft', 'slack_message']);
  assert.deepEqual(out.map((e) => e.object), ['slack-draft:Dr0CQ', 'slack-draft:Dr0CQ']);
  assert.equal(out[1].to, 'Ada');
  assert.equal(out[1].text, 'v2');
  assert.equal(out[1].verb, 'envoyé');
});

test('a Gmail draft deleted after its send leaves the sent mail only', () => {
  const lines = [
    ...call('mcp__claude_ai_Gmail__create_draft', { to: ['a@b.c'], subject: 'S', body: 'x' }, mcpText({ id: 'r-9' })),
    ...call('mcp__claude_ai_Gmail__send_message', { to: ['a@b.c'], subject: 'S', body: 'x' }, mcpText({ id: 'm1' })),
    ...call('mcp__claude_ai_Gmail__delete_draft', { draftId: 'r-9' }, mcpText({ ok: true })),
  ];
  const out = effectsOf(lines);
  assert.deepEqual(out.map((e) => [e.kind, e.verb]), [['gmail_draft', 'brouillon Gmail'], ['gmail_sent', 'envoyé'], ['gmail_draft', 'supprimé']]);
  assert.deepEqual(out.map((e) => e.object), ['gmail-draft:r-9', 'gmail:m1', 'gmail-draft:r-9'], 'a send with no draftId is not tied to the draft');
});

test('a Slack id the session already resolved shows as a name, the id kept for the tooltip', () => {
  const lines = [
    ...call('mcp__claude_ai_Slack__slack_read_user_profile', { user_id: 'U0000000ADA' }, mcpText({ result: 'ada.b (Ada B.)\nAcme\n' })),
    ...call('mcp__claude_ai_Slack__slack_search_channels', { query: 'mep' }, mcpText({ results: '## Channels (1 results)\n1. #mep (C0000000MEP) - public_channel' })),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'U0000000ADA', message: 'salut' }, mcpText({ message_link: 'x' })),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0000000MEP', message: 'go' }, mcpText({ message_link: 'y' })),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0UNKNOWN99', message: 'hm' }, mcpText({ message_link: 'z' })),
  ];
  const out = effectsOf(lines).filter((e) => e.kind === 'slack_message');
  assert.deepEqual(out.map((e) => [e.to, e.toId]), [['Ada B.', 'U0000000ADA'], ['#mep', 'C0000000MEP'], ['C0UNKNOWN99', 'C0UNKNOWN99']]);
});

test('draftPrompt: cancelling a Gmail draft orders delete_draft and nothing else', () => {
  const p = draftPrompt(gmail, { action: 'cancel' });
  assert.match(p, /delete_draft on r-1/);
  assert.match(p, /Do not send anything/);
  assert.throws(() => draftPrompt(slack, { action: 'cancel' }), /claudar/i);
});

import { slackDraftOf } from '../server/effects.mjs';

test('a Slack draft can be a claudar file: its header names the recipient, nothing is in Slack', () => {
  const file = '/home/x/.local/state/claudar/drafts/slack/U0000000GRA-reprise.md';
  const content = '---\nto: Grace\nchannel: U0000000GRA\nthread_ts: 1733760000.123456\n---\nmise à jour\nABC-1234 part jeudi\n';
  assert.deepEqual(slackDraftOf(file, content), { to: 'Grace', channelId: 'U0000000GRA', threadTs: '1733760000.123456', text: 'mise à jour\nABC-1234 part jeudi\n' });
  assert.equal(slackDraftOf('/home/x/notes/a.md', content), null);
  assert.equal(slackDraftOf(file, 'no header'), null, 'a file with no channel is not a draft');
  const lines = [
    ...call('Write', { file_path: file, content: content.replace('mise à jour', 'premier jet') }, 'ok'),
    ...call('Write', { file_path: file, content }, 'ok'),
  ];
  const [, d] = effectsOf(lines);
  assert.equal(d.kind, 'slack_local');
  assert.equal(d.to, 'Grace');
  assert.equal(d.text, 'mise à jour\nABC-1234 part jeudi\n');
  assert.deepEqual(d.ref, { file, channelId: 'U0000000GRA', threadTs: '1733760000.123456' });
  const sent = effectsOf([...lines, ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'U0000000GRA', message: 'mise à jour' }, mcpText({ message_link: 'https://x' })),
    ...call('Bash', { command: `rm '${file}'` }, '')]);
  assert.equal(sent.find((e) => e.kind === 'slack_message').object, `draft:${file}`);
});

test('draftPrompt for a claudar Slack draft sends it in its thread, then deletes the file', () => {
  const e = { kind: 'slack_local', to: 'Grace', text: 'a', ref: { file: '/f/U1-x.md', channelId: 'U1', threadTs: '17.5' } };
  const p = draftPrompt(e, { action: 'send', text: 'salut' });
  assert.match(p, /slack_send_message\b/);
  assert.match(p, /header of the draft file/);
  assert.doesNotMatch(p, /channel_id U1|17\.5/);
  assert.match(p, /rm .*\/f\/U1-x\.md/);
  assert.doesNotMatch(p, /slack_send_message_draft/);
  assert.throws(() => draftPrompt(e, { action: 'update', text: 'b' }), { code: 'bad_action' });
});

import { gmailDraftOf } from '../server/effects.mjs';

test('a Gmail draft can be a claudar file: recipients and subject in its header, nothing in Gmail', () => {
  const file = '/home/x/.local/state/claudar/drafts/gmail/mep-debut.md';
  const content = '---\nto: cab@acme.com, qa@acme.com\ncc: ada@acme.com\nsubject: Acme | Début de la Mise en Production\nformat: html\n---\n<p>Chers collègues,</p>\n';
  assert.deepEqual(gmailDraftOf(file, content), { to: ['cab@acme.com', 'qa@acme.com'], cc: ['ada@acme.com'], subject: 'Acme | Début de la Mise en Production', isHtml: true, text: '<p>Chers collègues,</p>\n' });
  assert.equal(gmailDraftOf(file, '---\nsubject: x\n---\nbody'), null, 'no recipient, no draft');
  assert.equal(gmailDraftOf('/home/x/.local/state/claudar/drafts/slack/a.md', content), null);
  const lines = call('Write', { file_path: file, content }, 'ok');
  const [d] = effectsOf(lines);
  assert.equal(d.kind, 'gmail_local');
  assert.equal(d.title, 'Acme | Début de la Mise en Production');
  assert.equal(d.to, 'cab@acme.com, qa@acme.com, ada@acme.com');
  assert.equal(d.ref.file, file);
  const sent = effectsOf([...lines, ...call('mcp__claude_ai_Gmail__send_message', { to: ['cab@acme.com'], subject: 'Acme | Début de la Mise en Production', body: 'x' }, 'ok'),
    ...call('Bash', { command: `rm ${file}` }, '')]);
  assert.equal(sent.find((e) => e.kind === 'gmail_sent').object, `draft:${file}`);
});

test('draftPrompt for a claudar Gmail draft sends it with its recipients, then deletes the file', () => {
  const e = { kind: 'gmail_local', to: 'a@x.com', title: 'Sujet', text: 'a', ref: { file: '/f/g.md', to: ['a@x.com'], cc: ['b@x.com'], subject: 'Sujet', isHtml: true } };
  const p = draftPrompt(e, { action: 'send', text: '<p>salut</p>' });
  assert.match(p, /send_message/);
  assert.match(p, /htmlBody/);
  assert.match(p, /a@x\.com/);
  assert.match(p, /cc: b@x\.com/);
  assert.match(p, /Sujet/);
  assert.match(p, /rm .*\/f\/g\.md/);
  assert.doesNotMatch(p, /create_draft/);
  assert.throws(() => draftPrompt(e, { action: 'cancel', text: '' }), { code: 'bad_action' });
});

test('a Gmail draft sent by its id shows what the session read of it, and its draft card goes', () => {
  const draft = { id: 'r-7', toRecipients: ['cab@acme.com', 'qa@acme.com'], ccRecipients: ['ada@acme.com'], subject: 'Acme | Fin de la MEP', htmlBody: '<p>Chers collègues,</p>' };
  const lines = [
    ...call('mcp__claude_ai_Gmail__list_drafts', { query: 'subject:MEP' }, mcpText({ drafts: [draft] })),
    ...call('mcp__claude_ai_Gmail__send_message', { draftId: 'r-7' }, mcpText({ id: 'm7' })),
  ];
  const [e] = effectsOf(lines);
  assert.equal(e.kind, 'gmail_sent');
  assert.equal(e.to, 'cab@acme.com, qa@acme.com, ada@acme.com');
  assert.equal(e.title, 'Acme | Fin de la MEP');
  assert.equal(e.text, '<p>Chers collègues,</p>');
  assert.equal(e.ref.isHtml, true);
});

test('a Gmail draft written then sent by its id leaves the sent mail only, with the draft\'s content', () => {
  const lines = [
    ...call('mcp__claude_ai_Gmail__create_draft', { to: ['a@b.c'], subject: 'S', body: 'bonjour' }, mcpText({ id: 'r-8' })),
    ...call('mcp__claude_ai_Gmail__send_message', { draftId: 'r-8' }, mcpText({ id: 'm8' })),
  ];
  const out = effectsOf(lines);
  assert.deepEqual(out.map((e) => e.kind), ['gmail_draft', 'gmail_sent']);
  assert.equal(out[1].object, 'gmail-draft:r-8');
  assert.equal(out[1].to, 'a@b.c');
  assert.equal(out[1].text, 'bonjour');
  assert.equal(out[1].ref.isHtml, false);
});

test('a local Slack draft then a send with no fact linking them stay two objects', () => {
  const file = '/h/.local/state/claudar/drafts/slack/C0123456789-x.md';
  const out = effectsOf([
    ...call('Write', { file_path: file, content: '---\nto: #mep\nchannel: C0123456789\n---\nsalut' }, 'ok'),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0123456789', message: 'autre chose' }, mcpText({ message_link: 'https://acme.slack.com/archives/C0123456789/p1796927350439729' })),
  ]);
  assert.deepEqual(out.map((e) => e.object), [`draft:${file}`, 'slack:C0123456789:1796927350.439729']);
});

test('a send followed by rm of its draft file joins the draft object', () => {
  const file = '/h/.local/state/claudar/drafts/slack/C0123456789-x.md';
  const out = effectsOf([
    ...call('Write', { file_path: file, content: '---\nto: #mep\nchannel: C0123456789\n---\nsalut' }, 'ok'),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0123456789', message: 'salut' }, mcpText({ message_link: 'https://acme.slack.com/archives/C0123456789/p1' })),
    ...call('Bash', { command: `rm ${file} && ls`, description: 'Delete the sent draft' }, ''),
  ]);
  assert.deepEqual(out.map((e) => [e.kind, e.verb, e.object]), [
    ['slack_local', 'brouillon', `draft:${file}`], ['slack_message', 'envoyé', `draft:${file}`], ['slack_local', 'supprimé', `draft:${file}`]]);
});

test('draftPrompt: an HTML Gmail draft is sent and updated as htmlBody', () => {
  const html = { ...gmail, text: '<p>old</p>', ref: { draftId: 'r-1', isHtml: true } };
  assert.match(draftPrompt(html, { action: 'send', text: '<p>new</p>' }), /htmlBody/);
  assert.match(draftPrompt(html, { action: 'update', text: '<p>new</p>' }), /htmlBody/);
});

test('a channel only posted to gets the name another session saw, and names seen here are kept for the others', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createSlackNames } = await import('../server/slacknames.mjs');
  const file = join(mkdtempSync(join(tmpdir(), 'names-')), 'slack-names.json');
  const seen = createSlackNames({ file });
  effectsOf(call('mcp__claude_ai_Slack__slack_search_channels', { query: 'alert' }, mcpText({ results: '#ci-alerts (C0000000DEV)' })), { knownNames: seen });
  const later = createSlackNames({ file });
  const [e] = effectsOf(call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0000000DEV', message: 'rien de nouveau' }, mcpText({ message_link: 'x' })), { knownNames: later });
  assert.equal(e.to, '#ci-alerts');
  assert.equal(e.toId, 'C0000000DEV');
  const [unknown] = effectsOf(call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0000000XYZ', message: 'x' }, mcpText({ message_link: 'x' })), { knownNames: later });
  assert.equal(unknown.to, 'C0000000XYZ');
});

import { latestDraftIdsOf, observedChanges } from '../server/effects.mjs';

test('only the latest version of a still-open draft carries the gestures', () => {
  const file = '/h/.local/state/claudar/drafts/jira/ABC-1-x.md';
  const open = effectsOf([...call('Write', { file_path: file, content: 'v1' }, 'ok'), ...call('Write', { file_path: file, content: 'v2' }, 'ok')]);
  assert.deepEqual(latestDraftIdsOf(open), [open[1].id]);
  const sent = effectsOf([...call('Write', { file_path: file, content: 'v1' }, 'ok'),
    ...call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-1', commentBody: 'v1' }, 'ok'),
    ...call('Bash', { command: `rm '${file}'` }, '')]);
  assert.deepEqual(latestDraftIdsOf(sent), [], 'a sent or deleted draft has no gestures left');
  const slack = effectsOf(call('mcp__claude_ai_Slack__slack_send_message_draft', { channel_id: 'U1', message: 'x' }, mcpText({ draft_id: 'D1' })));
  assert.deepEqual(latestDraftIdsOf(slack), [slack[0].id], 'a connector draft not yet sent is open too');
});

test('an observed change is one the session did not cause', () => {
  const actions = [{ object: 'mr:p!1', at: '2026-12-10T10:00:00Z' }, { object: 'jira:ABC-1', at: '2026-12-10T10:00:00Z' }];
  const history = {
    'mr:p!1': [{ at: '2026-12-10T10:00:05Z', value: 'opened' }, { at: '2026-12-10T15:00:00Z', value: 'merged' }],
    'jira:ABC-1': [{ at: '2026-12-10T10:00:30Z', value: 'Done' }],
  };
  assert.deepEqual(observedChanges(actions, history), [{ object: 'mr:p!1', at: '2026-12-10T15:00:00Z', value: 'merged' }]);
});

test('draftPrompt for a Jira draft naming someone asks for a real mention', () => {
  const d = { id: 'j', kind: 'jira_draft', state: 'done', to: 'ABC-1', text: 'x', ref: { key: 'ABC-1', file: '/h/.local/state/claudar/drafts/jira/ABC-1-x.md' } };
  const p = draftPrompt(d, { action: 'send', text: '@Ken Thompson livré en production.' });
  assert.match(p, /contentFormat: html/);
  assert.match(p, /data-type="mention"/);
  assert.match(p, /lookupJiraAccountId/);
  assert.doesNotMatch(draftPrompt(d, { action: 'send', text: 'Livré en production.' }), /mention/);
});

import { homedir } from 'node:os';
import { draftDeletionsOf } from '../server/effects.mjs';

test('one rm of several drafts deletes each of them', () => {
  const D = '/h/.local/state/claudar/drafts';
  assert.deepEqual(draftDeletionsOf(`rm ${D}/gmail/a.md ${D}/slack/C1-b.md && ls`).map((d) => d.file), [`${D}/gmail/a.md`, `${D}/slack/C1-b.md`]);
});

test('a draft removed by a relative path after cd into drafts/, or by ~, is resolved', () => {
  const D = `${homedir()}/.local/state/claudar/drafts`;
  assert.deepEqual(draftDeletionsOf('cd ~/.local/state/claudar/drafts && rm gmail/fin.md slack/C1-fin.md jira/ABC-1-x.md && ls').map((d) => [d.kind, d.file]),
    [['gmail_local', `${D}/gmail/fin.md`], ['slack_local', `${D}/slack/C1-fin.md`], ['jira_draft', `${D}/jira/ABC-1-x.md`]]);
  assert.deepEqual(draftDeletionsOf('rm ~/.local/state/claudar/drafts/gmail/a.md').map((d) => d.file), [`${D}/gmail/a.md`]);
});

test('a workstation command is named by its program, not an env prefix or a pipe', () => {
  const verbs = effectsOf([
    ...call('Bash', { command: 'SUDO_ASKPASS=~/.local/bin/x sudo -A apt install y' }, ''),
    ...call('Bash', { command: '(crontab -l; echo "x") | crontab -' }, ''),
    ...call('Bash', { command: '[ "$(git rev-parse --short HEAD)" = abc ] && git push -q origin main' }, ''),
  ]).map((e) => e.verb);
  assert.deepEqual(verbs, ['sudo', 'crontab', 'git push']);
});

import { groupByObject } from '../web/effectsgroup.js';

test('a support MEP as it ran on 2026-12-10: every type, every draft told whole', () => {
  const D = `${homedir()}/.local/state/claudar/drafts`;
  const mail = `${D}/gmail/mep-fin.md`;
  const slackFile = `${D}/slack/C0000000001-mep-fin.md`;
  const jiraFile = `${D}/jira/ABC-2-livre.md`;
  const lines = [
    ...call('mcp__claude_ai_Atlassian_MCP__createJiraIssue', { projectKey: 'ABC', summary: 'S' }, mcpText({ issues: { nodes: [{ key: 'ABC-1' }] } })),
    ...call('Bash', { command: 'slots worktree ai-orchestrator ABC-1 --slug x', description: 'Create' }, 'worktree → /h/.slots/worktrees/ABC-1-x/ai-orchestrator'),
    ...call('mcp__claude_ai_Atlassian_MCP__transitionJiraIssue', { issueIdOrKey: 'ABC-1', targetStatus: { name: 'In Development' } }, mcpText({})),
    ...call('Write', { file_path: mail, content: '---\nto: cab@example.com\nsubject: Fin\nformat: html\n---\n<p>Fin</p>' }, 'ok'),
    ...call('Write', { file_path: slackFile, content: '---\nto: #mep\nchannel: C0000000001\nthread_ts: 1796926991.404079\n---\nFin' }, 'ok'),
    ...call('Write', { file_path: jiraFile, content: '@Agent livré' }, 'ok'),
    ...call('mcp__claude_ai_Gmail__send_message', { to: ['cab@example.com'], subject: 'Fin', htmlBody: '<p>Fin</p>' }, mcpText({ id: 'm1', viewUrl: 'https://mail.google.com/x' })),
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0000000001', thread_ts: '1796926991.404079', message: 'Fin' }, mcpText({ message_link: 'https://x.slack.com/archives/C0000000001/p1796927350439729' })),
    ...call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-2', commentBody: '@Agent livré' }, mcpText({})),
    ...call('Bash', { command: 'cd ~/.local/state/claudar/drafts && rm gmail/mep-fin.md slack/C0000000001-mep-fin.md jira/ABC-2-livre.md && ls', description: 'Delete the sent drafts' }, ''),
    ...call('Bash', { command: 'git push -q origin main', description: 'Push main' }, ''),
    ...call('Bash', { command: 'git worktree remove /h/.slots/worktrees/ABC-1-x/ai-orchestrator', description: 'Remove' }, ''),
  ];
  const actions = effectsOf(lines);
  assert.deepEqual(actions.map((a) => `${a.kind} · ${a.verb}`), [
    'jira · créé', 'worktree · créé', 'jira · déplacé', 'gmail_local · brouillon', 'slack_local · brouillon', 'jira_draft · brouillon',
    'gmail_sent · envoyé', 'slack_message · envoyé', 'jira · commenté', 'gmail_local · supprimé', 'slack_local · supprimé', 'jira_draft · supprimé',
    'machine · git push', 'worktree · supprimé']);
  const histories = Object.fromEntries(groupByObject([...actions].reverse(), []).map((o) => [o.object, o.entries.map((e) => e.verb).join(', ')]));
  assert.equal(histories[`draft:${mail}`], 'brouillon, envoyé, supprimé');
  assert.equal(histories[`draft:${slackFile}`], 'brouillon, envoyé, supprimé');
  assert.equal(histories[`draft:${jiraFile}`], 'brouillon, commenté, supprimé');
  assert.equal(histories['jira:ABC-1'], 'créé, déplacé');
  assert.equal(histories['worktree:ABC-1'], 'créé, supprimé');
});

import { settleActions } from '../server/effects.mjs';

test('a draft written by heredoc, seen by the trace, still joins its send', () => {
  const file = '/h/.local/state/claudar/drafts/slack/C0000000001-x.md';
  const transcript = effectsOf([
    ...call('mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0000000001', message: 'salut' }, mcpText({ message_link: 'https://x.slack.com/archives/C0000000001/p1796927350439729' }), { at: '2026-12-10T13:00:05Z' }),
    ...call('Bash', { command: `rm ${file}` }, '', { at: '2026-12-10T13:00:06Z' }),
  ]);
  const traced = { id: 'trace:1', at: '2026-12-10T13:00:01Z', state: 'done', kind: 'slack_local', verb: 'brouillon', text: 'salut', ref: { file, channelId: 'C0000000001' }, object: `draft:${file}`, category: 'Communication' };
  const merged = settleActions([traced, ...transcript]);
  assert.deepEqual(merged.map((a) => [a.verb, a.object]), [['brouillon', `draft:${file}`], ['envoyé', `draft:${file}`], ['supprimé', `draft:${file}`]]);
});

test('a draft file name reused after a send starts a new draft, with its gestures', () => {
  const file = '/h/.local/state/claudar/drafts/jira/ABC-1-x.md';
  const actions = effectsOf([
    ...call('Write', { file_path: file, content: 'v1' }, 'ok'),
    ...call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-1', commentBody: 'v1' }, 'ok'),
    ...call('Bash', { command: `rm ${file}` }, ''),
    ...call('Write', { file_path: file, content: 'autre chose' }, 'ok'),
  ]);
  assert.equal(actions[3].verb, 'brouillon');
  assert.notEqual(actions[3].object, actions[0].object);
  assert.deepEqual(latestDraftIdsOf(actions), [actions[3].id]);
});

test('the first status ever recorded is the baseline, not an observed change', () => {
  const actions = [{ object: 'jira:ABC-1', at: '2026-12-10T10:00:00Z' }];
  const history = { 'jira:ABC-1': [{ at: '2026-12-10T09:00:00Z', value: 'New' }, { at: '2026-12-10T12:00:00Z', value: 'Done' }] };
  assert.deepEqual(observedChanges(actions, history), [{ object: 'jira:ABC-1', at: '2026-12-10T12:00:00Z', value: 'Done' }]);
});

test('a Jira comment keeps its whole text for the preview, its card line stays short', () => {
  const body = `<p>@Ken livré en production.</p><p>${'x'.repeat(200)}</p>`;
  const [e] = effectsOf(call('mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment', { issueIdOrKey: 'ABC-1234', commentBody: body, contentFormat: 'html' }, 'ok'));
  assert.equal(e.text, body);
  assert.equal(e.ref.isHtml, true);
  assert.ok(e.action.detail.length <= 140);
});

const at = (cwd, lines) => lines.map((l) => ({ ...l, cwd }));
const bash = (command, description = 'Run', cwd = '/r/w') => at(cwd, call('Bash', { command, description }, 'ok'));
const kindsOf = (lines) => effectsOf(lines).map((e) => e.kind);

test('one command gives as many actions as it has effects', () => {
  const effects = effectsOf(bash('git push && gh pr create --fill'));
  assert.deepEqual(effects.map((e) => e.kind), ['machine', 'mr']);
  assert.equal(effects[1].id, `${effects[0].id}#1`);
  assert.deepEqual(kindsOf(bash('npm i -g a; printf x > ~/.config/b; frobnicate')), ['machine', 'outside', 'unknown']);
});

test('a test run belongs to Tests, what runs beside it stays', () => {
  assert.deepEqual(kindsOf(bash('node --test test/a.test.mjs')), []);
  assert.deepEqual(kindsOf(bash('npm test && git push')), ['machine']);
});

test('the session’s folder and the worktrees it added are the project', () => {
  assert.deepEqual(kindsOf(bash('git commit -m x')), ['project']);
  assert.deepEqual(kindsOf([...bash('git worktree add ../w2 base'), ...bash('echo x > /r/w2/a'), ...bash('echo x > /r/other/a')]), ['worktree', 'project', 'outside']);
  assert.deepEqual(kindsOf([...bash('ls'), ...bash('echo x > a', 'Run', '/r/elsewhere')]), ['outside']);
});

test('a session started in the home folder has no project', () => {
  assert.deepEqual(kindsOf(bash('echo x > a', 'Run', homedir())), ['outside']);
});

test('tools: a read is nothing, a message to another session is, one to a subagent is not', () => {
  assert.deepEqual(kindsOf(call('Read', { file_path: '/a' }, 'x')), []);
  assert.deepEqual(kindsOf(call('SendMessage', { to: 'other', message: 'hi' }, 'ok')), ['session']);
  assert.deepEqual(kindsOf([...call('Agent', { name: 'reviewer', prompt: 'x' }, 'agentId: a1b2c3'), ...call('SendMessage', { to: 'reviewer', message: 'hi' }, 'ok'), ...call('SendMessage', { to: 'a1b2c3', message: 'hi' }, 'ok')]), []);
});

test('a new action says what it is and where it goes', () => {
  const [e] = effectsOf(bash('printf x > ~/.config/a', 'Write it'));
  assert.equal(e.category, 'Réglages');
  assert.equal(e.verb, 'écrit');
  assert.equal(e.title, '~/.config/a');
  assert.equal(e.object, `file:${homedir()}/.config/a`);
  assert.equal(e.command, 'printf x > ~/.config/a');
});

test('a draft file written by a shell command stays the draft trace’s', () => {
  assert.deepEqual(kindsOf(bash("cat > ~/.local/state/claudar/drafts/slack/C1-x.md <<'EOF'\nx\nEOF")), []);
});

test('a test run keeps the file it redirects into, a glob over drafts is told', () => {
  assert.deepEqual(kindsOf(bash('make test > ~/.bashrc')), ['outside']);
  assert.deepEqual(kindsOf(bash('rm -rf ~/.local/state/claudar/drafts/slack/*')), ['outside']);
});

test('an action says why, what, where and what came of it', () => {
  const [run] = effectsOf(at('/r/w', call('Bash', { command: 'frobnicate --all', description: 'Frobnicate everything' }, 'one\ntwo\n\nthree\nfour\n')));
  assert.equal(run.why, 'Frobnicate everything');
  assert.equal(run.folder, '/r/w');
  assert.equal(run.output, 'two\nthree\nfour');
  const [message] = effectsOf(call('SendMessage', { to: 'other', message: 'are you there' }, 'ok'));
  assert.equal(message.detail, 'are you there');
  assert.equal(message.output, null);
  const [edit] = effectsOf(at('/r/w', call('Edit', { file_path: '/r/w/a', old_string: 'x = 1', new_string: 'x = 2' }, 'ok')));
  assert.equal(edit.detail, '- x = 1\n+ x = 2');
  const [failed] = effectsOf(call('BrandNewTool', { target: 'a', n: 2 }, 'Error: nope', { isError: true }));
  assert.equal(failed.detail, 'target: a\nn: 2');
  assert.equal(failed.output, 'Error: nope');
});

test('the harness’s own notes are not a command’s output', () => {
  const [run] = effectsOf(call('Bash', { command: 'frobnicate' }, 'done\nShell cwd was reset to /x\n[This command modified 1 file you\'ve previously read: a. Call Read before editing.]'));
  assert.equal(run.output, 'done');
});

test('a Monitor watch and an unrecognised background command are tasks, not effects', () => {
  assert.deepEqual(effectsOf(call('Monitor', { command: 'until [ -f /home/me/page.json ]; do sleep 1; done', description: 'wait' }, 'done')), []);
  assert.deepEqual(effectsOf(call('Bash', { command: 'node /home/me/rig.mjs', run_in_background: true }, 'started')), []);
  assert.equal(effectsOf(call('Bash', { command: 'node /home/me/rig.mjs' }, 'ok')).length, 1);
});

test('a test run is left to Tests', () => {
  assert.deepEqual(effectsOf(call('Bash', { command: 'npm test' }, 'ok')), []);
});

test('addCommentToJiraIssue is a Jira comment too', () => {
  const [e] = effectsOf(call('mcp__claude_ai_Atlassian_MCP__addCommentToJiraIssue', { issueIdOrKey: 'ABC-1', commentBody: 'Bonjour' }, 'ok'));
  assert.deepEqual([e.kind, e.verb, e.text], ['jira', 'commenté', 'Bonjour']);
});

test('a connector write is named by its tool, not by the whole connector name', () => {
  const [e] = effectsOf(call('mcp__claude_ai_Google_Calendar__create_event', { summary: 'Standup' }, '{}'));
  assert.deepEqual([e.verb, e.title], ['create_event', 'Google Calendar › create_event']);
});

test('the description a connector call sends is its content, not why the session ran it', () => {
  const [ticket] = effectsOf(call('mcp__claude_ai_Atlassian_MCP__createJiraIssue', { summary: 'Export times out', description: 'Steps to reproduce' }, mcpText({ key: 'ABC-2' })));
  assert.equal(ticket.why, null);
  const [command] = effectsOf(call('Bash', { command: 'git push', description: 'Push the branch' }, 'ok'));
  assert.equal(command.why, 'Push the branch');
});

test('a deleted draft keeps the recipient of its last write', () => {
  const file = '/h/.local/state/claudar/drafts/slack/a.md';
  const actions = effectsOf([
    ...call('Write', { file_path: file, content: '---\nto: #team\nchannel: C0123456789\n---\nhello\n' }, 'ok'),
    ...call('Bash', { command: `rm ${file}` }, 'ok'),
  ]);
  const gone = actions.find((a) => a.verb === 'supprimé');
  assert.equal(gone.to, '#team');
});
