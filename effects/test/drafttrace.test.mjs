import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import './effects-core.mjs';
await import(host('test/team-profile.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createDraftTrace, draftWritesInBash } from '../server/drafttrace.mjs';

const root = () => {
  const home = mkdtempSync(join(tmpdir(), 'drafttrace-'));
  const dir = join(home, '.local/state/claudar/drafts');
  for (const k of ['slack', 'gmail', 'jira']) mkdirSync(join(dir, k), { recursive: true });
  return { dir, journal: join(home, 'drafts-log.jsonl') };
};
const at = (s) => new Date(Date.parse('2026-12-10T13:00:00Z') + s * 1000).toISOString();
const bash = (command, t) => [{ type: 'assistant', timestamp: at(t), message: { content: [{ type: 'tool_use', id: `b${t}`, name: 'Bash', input: { command } }] } }];
const write = (file_path, content, t) => [{ type: 'assistant', timestamp: at(t), message: { content: [{ type: 'tool_use', id: `w${t}`, name: 'Write', input: { file_path, content } }] } }];
const slackDraft = '---\nto: #mep\nchannel: C0123456789\n---\nsalut\n';

test('a heredoc write and an rm under drafts/ are read from Bash text', () => {
  const D = '/h/.local/state/claudar/drafts';
  assert.deepEqual(draftWritesInBash(`cat > ${D}/gmail/a.md <<'EOF'\nx\nEOF\nrm ${D}/slack/b.md`),
    [{ path: `${D}/gmail/a.md`, event: 'written', content: 'x\n' }, { path: `${D}/slack/b.md`, event: 'deleted' }]);
  assert.deepEqual(draftWritesInBash('cat > /tmp/notes.md <<EOF\nx\nEOF'), [], 'outside drafts/ is not a draft');
});

test('a heredoc write and an rm through ~, $HOME or ${HOME} name the absolute path', () => {
  const home = homedir();
  for (const prefix of ['~', '$HOME', '${HOME}']) {
    const written = draftWritesInBash(`cat > ${prefix}/.local/state/claudar/drafts/github/a.md <<'EOF'\nx\nEOF\nrm ${prefix}/.local/state/claudar/drafts/github/b.md`);
    assert.deepEqual(written, [
      { path: `${home}/.local/state/claudar/drafts/github/a.md`, event: 'written', content: 'x\n' },
      { path: `${home}/.local/state/claudar/drafts/github/b.md`, event: 'deleted' },
    ], prefix);
  }
});

test('a journal event and a Write on the same file within seconds are one action', () => {
  const { dir, journal } = root();
  let t = 0;
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(t)) });
  const file = join(dir, 'slack/C0123456789-x.md');
  t = 2; trace.record({ path: file, event: 'created', content: slackDraft });
  assert.deepEqual(trace.eventsFor(write(file, slackDraft, 0), []), [], 'the Write already makes the action');
});

test('a heredoc write seen only by the journal becomes an action of the session that ran it', () => {
  const { dir, journal } = root();
  let t = 0;
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(t)) });
  const file = join(dir, 'slack/C0123456789-x.md');
  t = 1; trace.record({ path: file, event: 'created', content: slackDraft });
  const [a] = trace.eventsFor(bash(`cat > ${file} <<'EOF'\n${slackDraft}EOF`, 0), []);
  assert.deepEqual([a.kind, a.verb, a.object, a.to, a.text], ['slack_local', 'brouillon', `draft:${file}`, '#mep', 'salut\n']);
});

test('a heredoc write while Claudar was down is backfilled from the Bash text', () => {
  const { dir, journal } = root();
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(0)) });
  const file = join(dir, 'slack/C0123456789-x.md');
  const [a] = trace.eventsFor(bash(`cat > ${file} <<'EOF'\n${slackDraft}EOF`, 0), []);
  assert.deepEqual([a.kind, a.verb, a.text], ['slack_local', 'brouillon', 'salut\n']);
});

test('Claudar’s own write is attributed by sessionId, and a later write reads as a rewrite', () => {
  const { dir, journal } = root();
  let t = 0;
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(t)) });
  const file = join(dir, 'jira/ABC-1-x.md');
  t = 60; trace.record({ path: file, event: 'written', content: 'v2', sessionId: 'S' });
  const [a] = trace.eventsFor(write(file, 'v1', 0), ['S']);
  assert.deepEqual([a.kind, a.verb, a.text], ['jira_draft', 'réécrit', 'v2']);
});

test('an event no transcript names belongs to no session', () => {
  const { dir, journal } = root();
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(0)) });
  trace.record({ path: join(dir, 'jira/ABC-2-x.md'), event: 'created', content: 'x' });
  assert.deepEqual(trace.eventsFor(bash('git status', 0), ['S']), []);
});

test('an entry is pruned 30 days after its draft is deleted, not before', () => {
  const { dir, journal } = root();
  const day = 86_400;
  let t = 0;
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(t)) });
  const file = join(dir, 'jira/ABC-3-x.md');
  trace.record({ path: file, event: 'created', content: 'x', sessionId: 'S' });
  t = 1; trace.record({ path: file, event: 'deleted', sessionId: 'S' });
  t = 29 * day; trace.prune();
  assert.equal(trace.eventsFor([], ['S']).length, 2);
  t = 31 * day; trace.prune();
  assert.equal(trace.eventsFor([], ['S']).length, 0);
});

test('the watcher journals a file created, rewritten and removed', async () => {
  const { dir, journal } = root();
  const trace = createDraftTrace({ dir, journal });
  trace.start();
  const file = join(dir, 'jira/ABC-4-x.md');
  const settle = () => new Promise((r) => setTimeout(r, 150));
  writeFileSync(file, 'a'); await settle();
  writeFileSync(file, 'b'); await settle();
  rmSync(file); await settle();
  trace.stop();
  assert.deepEqual(trace.entries().map((e) => e.event), ['created', 'written', 'deleted']);
});

test('a watcher that cannot start leaves Claudar running', () => {
  const trace = createDraftTrace({ dir: '/nonexistent/claudar/drafts', journal: '/nonexistent/log.jsonl' });
  assert.doesNotThrow(() => trace.start());
  trace.stop();
});
