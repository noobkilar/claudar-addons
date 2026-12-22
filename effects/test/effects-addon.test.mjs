import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activate } from '../server.mjs';
import { core } from './effects-core.mjs';
const { readManifest } = await import(host('server/installed.mjs'));

const root = () => mkdtempSync(join(tmpdir(), 'claudar-effects-'));
const slackDraft = [
  { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__claude_ai_Slack__slack_send_message_draft', input: { channel_id: 'C1', message: 'hello' } }] } },
  { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '{"message_context":{"message_ts":"1.2"},"channel_link":"https://x.slack.com/archives/C1"}' }] }] } },
];

function claudar({ lines = slackDraft, saved = {}, dir = root() } = {}) {
  const path = join(dir, 'session.jsonl');
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return {
    core: { ...core },
    session: (id) => (id === 's1' ? { path, cwd: dir } : null),
    rows: () => [],
    worktrees: async () => ({ rows: [] }),
    send: async () => ({ error: 'not_live' }),
    savedState: (key) => saved[key],
    dataDir: join(dir, 'data'),
    configDir: join(dir, 'config'),
    draftsDir: join(dir, 'drafts'),
    journalDir: dir,
    dir,
  };
}
const get = (made, key, query) => made.routes[key]({ url: new URL(`http://x/?${new URLSearchParams(query)}`), body: {} });

test('the manifest is a shipped addon', () => {
  const { error, manifest } = readManifest(new URL('..', import.meta.url).pathname, { isShipped: true });
  assert.equal(error, undefined);
  assert.equal(manifest.id, 'effects');
});

test('a session’s effects are served under the addon’s routes, a draft cancelled before the move stays cancelled', async () => {
  const { actions: [draft] } = (await get(activateAndStop(claudar()), 'GET /effects', { sessionId: 's1' })).json;
  assert.equal(draft.kind, 'slack_draft');
  const cancelled = { [`slack:${draft.ref?.draftId ?? draft.id}`]: '2026-12-01T11:00:00Z' };
  const after = (await get(activateAndStop(claudar({ saved: { cancelledDrafts: cancelled } })), 'GET /effects', { sessionId: 's1' })).json;
  assert.equal(after.actions[0].isCancelled, true);
});

test('cancelling a Slack draft is kept in the addon’s folder', async () => {
  const given = claudar();
  const first = activate(given);
  const { actions: [draft] } = (await get(first, 'GET /effects', { sessionId: 's1' })).json;
  const answer = await first.routes['POST /draft']({ body: { sessionId: 's1', effectId: draft.id, action: 'cancel' } });
  assert.equal(answer.json.isCancelled, true);
  first.stop();
  const again = (await get(activateAndStop(given), 'GET /effects', { sessionId: 's1' })).json;
  assert.equal(again.actions[0].isCancelled, true);
});

test('an unknown session and a file outside a repository', async () => {
  const made = activateAndStop(claudar());
  assert.equal((await get(made, 'GET /effects', { sessionId: 'nope' })).status, 404);
  assert.deepEqual((await get(made, 'GET /repo-hooks', { sessionId: 'nope' })).json, { repo: null, files: [] });
});

test('a session that is not live gets no prompt', async () => {
  const made = activateAndStop(claudar({ lines: [] }));
  assert.equal((await made.routes['POST /draft']({ body: { sessionId: 's1', effectId: 'x', action: 'send' } })).status, 404);
});

test('stopping ends the draft watch', () => {
  const made = activate(claudar());
  made.stop();
  mkdirSync(join(root(), 'drafts'), { recursive: true });
});

function activateAndStop(given) {
  const made = activate(given);
  made.stop();
  return made;
}

test('the page reads the view shown and the date locale, not the selected row and the language', async () => {
  const page = await import('../web/core.js');
  page.use({ session: () => null, viewId: () => 's1', locale: () => 'fr', uiLocale: () => 'fr-CA', forge: {} });
  assert.deepEqual([page.currentViewId(), page.uiLocale()], ['s1', 'fr-CA']);
});

const bashLines = [
  { type: 'assistant', cwd: '/r/w', timestamp: '2026-12-01T10:00:00Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'herdr pane send-text 1 x' } }] } },
  { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
];
const post = (made, key, body) => made.routes[key]({ url: new URL('http://x/'), body });

test('a rule made in one session holds in every other, and can be taken back', async () => {
  const dir = root();
  const first = activateAndStop(claudar({ lines: bashLines, dir }));
  const before = (await get(first, 'GET /effects', { sessionId: 's1' })).json;
  assert.equal(before.hidden, 0);
  const { match, label } = before.actions[0].scopes.at(-1);
  assert.equal((await post(first, 'POST /rule', { match, do: 'hide', label })).json.rules.length, 1);
  const second = activateAndStop(claudar({ lines: bashLines, dir }));
  const after = (await get(second, 'GET /effects', { sessionId: 's1' })).json;
  assert.deepEqual([after.actions, after.hidden], [[], 1]);
  await post(second, 'POST /rule/remove', { match });
  await post(second, 'POST /rule', { match, do: 'approve', label });
  const approved = (await get(second, 'GET /effects', { sessionId: 's1' })).json.actions[0];
  assert.deepEqual([approved.group, approved.category], ['approved', 'Approuvées']);
  assert.equal((await post(second, 'POST /rule', { match: 'nope', do: 'hide' })).status, 400);
  assert.deepEqual((await post(second, 'POST /config', { hiddenGroups: ['scripts'] })).json.hiddenGroups, ['scripts']);
  assert.equal((await post(second, 'POST /publish', {})).status, 403);
});

test('a session’s effects are its own, a subagent’s are in its own view', async () => {
  const dir = root();
  const made = activateAndStop(claudar({ lines: bashLines, dir }));
  mkdirSync(join(dir, 'session', 'subagents'), { recursive: true });
  const agentLines = [{ type: 'assistant', isSidechain: true, cwd: '/r/w', timestamp: '2026-12-01T10:00:02Z', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Bash', input: { command: 'git push' } }] } }];
  writeFileSync(join(dir, 'session', 'subagents', 'agent-abc.jsonl'), agentLines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.deepEqual((await get(made, 'GET /effects', { sessionId: 's1' })).json.actions.map((a) => a.id), ['t1']);
  assert.deepEqual((await get(made, 'GET /effects', { sessionId: 's1', agentId: 'abc' })).json.actions.map((a) => a.id), ['a1']);
});

const gmailDraft = [
  { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', message: { content: [{ type: 'tool_use', id: 't2', name: 'mcp__claude_ai_Gmail__create_draft', input: { to: ['a@example.com'], subject: 's', body: 'b' } }] } },
  { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: '{"id":"r1"}' }] }] } },
];

test('a draft held on a terminal draft says why', async () => {
  const held = { id: 'h1', text: 'x' };
  const made = activateAndStop({ ...claudar({ lines: gmailDraft }), rows: () => [{ sessionId: 's1', pane: 'w1:p1' }], send: async () => ({ held, reason: 'terminal_draft' }) });
  const { actions: [draft] } = (await get(made, 'GET /effects', { sessionId: 's1' })).json;
  const answer = await made.routes['POST /draft']({ body: { sessionId: 's1', effectId: draft.id, action: 'cancel' } });
  assert.equal(answer.status, 202);
  assert.deepEqual(answer.json, { held, reason: 'terminal_draft' });
});

const writeLines = (file_path, content) => [
  { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path, content } }] } },
  { type: 'user', timestamp: '2026-12-01T10:00:01Z', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'ok' }] } },
];
function draftOnDisk(sub, content) {
  const dir = join(root(), 'claudar');
  const file = join(dir, 'drafts', sub, 'x.md');
  mkdirSync(join(dir, 'drafts', sub), { recursive: true });
  writeFileSync(file, content);
  return { file, given: claudar({ lines: writeLines(file, content), dir }) };
}

test('a ticket draft is rewritten under its header, then deleted', async () => {
  const head = '---\nrepo: acme/api\nissue: 12\n---\n';
  const { file, given } = draftOnDisk('github', `${head}avant\n`);
  const made = activateAndStop(given);
  const { actions: [d], latestDraftIds } = (await get(made, 'GET /effects', { sessionId: 's1' })).json;
  assert.deepEqual([d.kind, latestDraftIds], ['ticket_draft', [d.id]]);
  assert.equal((await post(made, 'POST /draft', { sessionId: 's1', effectId: d.id, action: 'update', text: 'après\n' })).json.isLocal, true);
  assert.equal(readFileSync(file, 'utf8'), `${head}après\n`);
  const [latest] = (await get(made, 'GET /effects', { sessionId: 's1' })).json.latestDraftIds;
  assert.equal((await post(made, 'POST /draft', { sessionId: 's1', effectId: latest, action: 'cancel' })).json.isCancelled, true);
  assert.equal(existsSync(file), false);
});

test('a Slack draft shows names and is saved and sent with the markup of the file', async () => {
  const head = '---\nto: #mep\nchannel: C0123456789\n---\n';
  const { file, given } = draftOnDisk('slack', `${head}salut <@U0ZZZZZZZ8>\n`);
  const sent = [];
  const made = activateAndStop({ ...given, rows: () => [{ sessionId: 's1', pane: 'p' }], send: async (_id, text) => { sent.push(text); return {}; } });
  const { actions: [d] } = (await get(made, 'GET /effects', { sessionId: 's1' })).json;
  assert.equal(d.text, 'salut @personne inconnue\n');
  await post(made, 'POST /draft', { sessionId: 's1', effectId: d.id, action: 'update', text: 'merci @personne inconnue\n' });
  assert.equal(readFileSync(file, 'utf8'), `${head}merci <@U0ZZZZZZZ8>\n`);
  const [latest] = (await get(made, 'GET /effects', { sessionId: 's1' })).json.latestDraftIds;
  await post(made, 'POST /draft', { sessionId: 's1', effectId: latest, action: 'send', text: 'ok @personne inconnue' });
  assert.ok(sent[0].includes('ok <@U0ZZZZZZZ8>'));
  assert.doesNotMatch(sent[0], /C0123456789/);
});

// Two sessions both working: s1 is the one the guess would name, having acted last.
function twoSessions(dir, linesOfS2 = []) {
  const drafts = join(dir, 'claudar/drafts');
  mkdirSync(join(drafts, 'slack'), { recursive: true });
  const paths = { s1: join(dir, 's1.jsonl'), s2: join(dir, 's2.jsonl') };
  writeFileSync(paths.s1, '');
  writeFileSync(paths.s2, linesOfS2.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const sent = [];
  return {
    given: {
      ...claudar({ dir }),
      draftsDir: drafts,
      session: (id) => (paths[id] ? { path: paths[id], cwd: dir } : null),
      rows: () => [{ sessionId: 's1', pane: '1', status: 'working', lastActivityAt: new Date().toISOString() }, { sessionId: 's2', pane: '2', status: 'working', lastActivityAt: '2026-01-01T00:00:00Z' }],
      send: async (id, text) => { sent.push([id, text]); return {}; },
    },
    file: join(drafts, 'slack/C0123456789-x.md'),
    sent,
  };
}
const settle = () => new Promise((r) => setTimeout(r, 200));
const draftText = '---\nto: #team\nchannel: C0123456789\n---\nhello\n';
const actionsOf = async (made, sessionId) => (await get(made, 'GET /effects', { sessionId })).json;
const send = (made, sessionId, effect) => post(made, 'POST /draft', { sessionId, effectId: effect.id, action: 'send', text: effect.text });

for (const [form, call] of [
  ['the Write tool', (file) => ({ name: 'Write', input: { file_path: file, content: draftText } })],
  ['a heredoc', (file) => ({ name: 'Bash', input: { command: `cat > ${file} <<'EOF'\n${draftText}EOF` } })],
  ['a redirection', (file) => ({ name: 'Bash', input: { command: `printf '%s' x > ${file}` } })],
]) {
  test(`both sessions working: a draft written by ${form} shows in its session only`, async (t) => {
    const dir = root();
    const file = join(dir, 'claudar/drafts/slack/C0123456789-x.md');
    const lines = [{ type: 'assistant', cwd: dir, timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'w1', ...call(file) }] } }];
    const { given, sent } = twoSessions(dir, lines);
    const made = activate(given);
    t.after(() => made.stop());
    writeFileSync(file, draftText); await settle();
    assert.deepEqual((await actionsOf(made, 's1')).actions, []);
    const owner = await actionsOf(made, 's2');
    assert.equal(owner.actions.length, 1);
    assert.equal(owner.actions[0].isUnsure, undefined);
    assert.equal(owner.latestDraftIds.length, 1);
    assert.equal((await send(made, 's2', owner.actions[0])).status, undefined);
    assert.deepEqual(sent.map(([id]) => id), ['s2']);
  });
}

test('both sessions working and no transcript claims the draft: no send from the guessed one', async (t) => {
  const { given, file, sent } = twoSessions(root());
  const made = activate(given);
  t.after(() => made.stop());
  writeFileSync(file, draftText); await settle();
  assert.deepEqual((await actionsOf(made, 's2')).actions, []);
  const [guessed] = (await actionsOf(made, 's1')).actions;
  assert.equal(guessed.isUnsure, true);
  const answer = await send(made, 's1', guessed);
  assert.deepEqual([answer.status, answer.json.code], [409, 'unsure_session']);
  assert.equal((await post(made, 'POST /draft', { sessionId: 's1', effectId: guessed.id, action: 'update', text: 'new' })).json.isLocal, true);
  assert.equal((await actionsOf(made, 's1')).actions[0].isUnsure, true, 'editing proves no ownership');
  assert.deepEqual(sent, []);
});

test('a send order is given once, until the draft changes', async (t) => {
  const dir = root();
  const file = join(dir, 'claudar/drafts/slack/C0123456789-x.md');
  const { given, sent } = twoSessions(dir, [{ type: 'assistant', cwd: dir, timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: file, content: draftText } }] } }]);
  const made = activate(given);
  t.after(() => made.stop());
  writeFileSync(file, draftText); await settle();
  const [draft] = (await actionsOf(made, 's2')).actions;
  const [first, second] = await Promise.all([send(made, 's2', draft), send(made, 's2', draft)]);
  assert.deepEqual([first.status, second.json.code], [undefined, 'already_sending']);
  const [after] = (await actionsOf(made, 's2')).actions;
  assert.equal(after.isSending, true);
  assert.equal((await send(made, 's2', after)).json.code, 'already_sending');
  assert.equal(sent.length, 1);
  await post(made, 'POST /draft', { sessionId: 's2', effectId: after.id, action: 'update', text: 'another text' });
  const [changed] = (await actionsOf(made, 's2')).actions;
  assert.equal(changed.isSending, undefined);
  await send(made, 's2', changed);
  assert.equal(sent.length, 2);
});

test('a send from a card older than the file is refused, and the next read shows the new text', async () => {
  const { file, given } = draftOnDisk('slack', draftText);
  const sent = [];
  const made = activateAndStop({ ...given, rows: () => [{ sessionId: 's1', pane: 'p' }], send: async (_id, text) => { sent.push(text); return {}; } });
  const { actions: [old] } = await actionsOf(made, 's1');
  writeFileSync(file, draftText.replace('hello', 'goodbye'));
  const answer = await send(made, 's1', old);
  assert.deepEqual([answer.status, answer.json.code, sent], [409, 'not_latest', []]);
  const { actions, latestDraftIds } = await actionsOf(made, 's1');
  const latest = actions.find((a) => a.id === latestDraftIds[0]);
  assert.equal(latest.text, 'goodbye\n');
  await send(made, 's1', latest);
  assert.match(sent[0], /goodbye/);
});

test('a send the host refuses can be clicked again', async (t) => {
  const dir = root();
  const file = join(dir, 'claudar/drafts/slack/C0123456789-x.md');
  const { given } = twoSessions(dir, [{ type: 'assistant', cwd: dir, timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: file, content: draftText } }] } }]);
  const made = activate({ ...given, send: async () => ({ error: 'not_live' }) });
  t.after(() => made.stop());
  writeFileSync(file, draftText); await settle();
  const [draft] = (await actionsOf(made, 's2')).actions;
  await send(made, 's2', draft);
  assert.equal((await send(made, 's2', draft)).json.code, 'not_live');
});

test('a draft written by a subagent is sent by its session', async (t) => {
  const dir = root();
  const file = join(dir, 'claudar/drafts/slack/C0123456789-x.md');
  const { given, sent } = twoSessions(dir);
  mkdirSync(join(dir, 's2', 'subagents'), { recursive: true });
  writeFileSync(join(dir, 's2', 'subagents', 'agent-a1.jsonl'), `${JSON.stringify({ type: 'assistant', isSidechain: true, cwd: dir, timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: file, content: draftText } }] } })}\n`);
  const made = activate(given);
  t.after(() => made.stop());
  writeFileSync(file, draftText); await settle();
  assert.deepEqual((await actionsOf(made, 's1')).actions, []);
  const [draft] = (await actionsOf(made, 's2')).actions;
  assert.equal((await send(made, 's2', draft)).status, undefined);
  assert.deepEqual(sent.map(([id]) => id), ['s2']);
});

const slackSend = /slack_send_message[\s\S]*rm '[^']*drafts\/slack\/x\.md'/;
const gmailSend = /send_message: to: ada@example\.com; cc: bob@example\.com; subject: « Release »[\s\S]*rm '[^']*drafts\/gmail\/x\.md'/;
for (const [sub, content, order] of [
  ['slack', draftText, slackSend],
  ['gmail', '---\nto: ada@example.com\ncc: bob@example.com\nsubject: Release\n---\nhello\n', gmailSend],
]) {
  const local = () => {
    const { file, given } = draftOnDisk(sub, content);
    const sent = [];
    const made = activateAndStop({ ...given, rows: () => [{ sessionId: 's1', pane: 'p' }], send: async (_id, text) => { sent.push(text); return {}; } });
    return { file, sent, made };
  };

  test(`a local ${sub} draft: a stale card is refused, the latest one orders the text of the file`, async () => {
    const { file, sent, made } = local();
    const { actions: [old] } = await actionsOf(made, 's1');
    writeFileSync(file, content.replace('hello', 'goodbye'));
    assert.equal((await send(made, 's1', old)).json.code, 'not_latest');
    assert.deepEqual(sent, []);
    const { actions, latestDraftIds } = await actionsOf(made, 's1');
    await send(made, 's1', actions.find((a) => a.id === latestDraftIds[0]));
    assert.equal(sent.length, 1);
    assert.match(sent[0], order);
    assert.match(sent[0], /```text\ngoodbye\n/);
    assert.doesNotMatch(sent[0], /hello/);
  });

  test(`a local ${sub} draft is deleted from its card without reaching the session`, async () => {
    const { file, sent, made } = local();
    const { actions: [draft] } = await actionsOf(made, 's1');
    const answer = await post(made, 'POST /draft', { sessionId: 's1', effectId: draft.id, action: 'cancel' });
    assert.equal(answer.json.isCancelled, true);
    assert.equal(existsSync(file), false);
    assert.deepEqual(sent, []);
    assert.deepEqual((await actionsOf(made, 's1')).latestDraftIds, []);
  });
}
