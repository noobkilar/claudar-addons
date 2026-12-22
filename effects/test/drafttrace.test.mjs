import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import './effects-core.mjs';
await import(host('test/team-profile.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createDraftTrace, draftWritesInBash } from '../server/drafttrace.mjs';
import { draftsWrittenBy } from '../server/draftclaims.mjs';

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

test('a file replaced by a rename stays watched, and so does a folder created later', async (t) => {
  const { dir, journal } = root();
  const trace = createDraftTrace({ dir, journal });
  trace.start();
  t.after(() => trace.stop());
  const settle = () => new Promise((r) => setTimeout(r, 150));
  const replace = (file, content) => { writeFileSync(`${file}.tmp`, content); renameSync(`${file}.tmp`, file); };
  const file = join(dir, 'slack/x.md');
  for (const content of ['a', 'b', 'c']) { replace(file, content); await settle(); }
  writeFileSync(file, 'd'); await settle();
  mkdirSync(join(dir, 'github'));
  writeFileSync(join(dir, 'github/y.md'), 'a'); await settle();
  replace(join(dir, 'github/y.md'), 'b'); await settle();
  const seen = (path) => trace.entries().filter((e) => e.path === path).map((e) => e.content);
  assert.deepEqual(seen(file), ['a', 'b', 'c', 'd']);
  assert.deepEqual(seen(join(dir, 'github/y.md')), ['a', 'b']);
});

test('a version of an open draft the watcher missed is journalled when the draft is read', () => {
  const { dir, journal } = root();
  const file = join(dir, 'slack/x.md');
  const trace = createDraftTrace({ dir, journal });
  writeFileSync(file, slackDraft);
  trace.record({ path: file, event: 'created', content: slackDraft, sessionId: 'S' });
  const [draft] = trace.eventsFor([], ['S']);
  assert.equal(trace.catchUp([draft], 'S'), false, 'an unchanged file adds nothing');
  const changed = slackDraft.replace('salut', 'bonjour');
  const writtenAt = new Date(Date.now() + 60_000);
  writeFileSync(file, changed);
  utimesSync(file, writtenAt, writtenAt);
  assert.equal(trace.catchUp([draft], 'S'), true);
  const latest = trace.eventsFor([], ['S']).at(-1);
  assert.deepEqual([latest.text, latest.verb, latest.at], ['bonjour\n', 'réécrit', writtenAt.toISOString()]);
  assert.equal(trace.catchUp([latest], 'S'), false);
  rmSync(file);
  assert.equal(trace.catchUp([latest], 'S'), false);
});

test('a watcher that cannot start leaves Claudar running', () => {
  const trace = createDraftTrace({ dir: '/nonexistent/claudar/drafts', journal: '/nonexistent/log.jsonl' });
  assert.doesNotThrow(() => trace.start());
  trace.stop();
});

test('a heredoc to a relative path follows the last cd, or the call cwd', () => {
  const D = '/h/.local/state/claudar/drafts';
  const body = "cat > a.md <<'EOF'\nx\nEOF";
  assert.deepEqual(draftWritesInBash(`cd ${D}/gmail && ${body}`), [{ path: `${D}/gmail/a.md`, event: 'written', content: 'x\n' }]);
  assert.deepEqual(draftWritesInBash(`cd ${D} && cd slack && ${body}`), [{ path: `${D}/slack/a.md`, event: 'written', content: 'x\n' }]);
  assert.deepEqual(draftWritesInBash(`cd "${D}/jira"; ${body}`), [{ path: `${D}/jira/a.md`, event: 'written', content: 'x\n' }]);
  assert.deepEqual(draftWritesInBash(body, `${D}/gmail`), [{ path: `${D}/gmail/a.md`, event: 'written', content: 'x\n' }]);
  assert.deepEqual(draftWritesInBash(`cd /tmp && ${body}`), [], 'a relative path outside drafts/ is not a draft');
});

test('a draft written after a cd into drafts/ is an action of the session, and a later rm after the same cd deletes it', () => {
  const { dir, journal } = root();
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(0)) });
  const lines = [...bash(`cd ${dir}/slack && cat > C0123456789-x.md <<'EOF'\n${slackDraft}EOF`, 0), ...bash(`cd ${dir}/slack && rm C0123456789-x.md`, 5)];
  const found = trace.eventsFor(lines, ['S']);
  assert.deepEqual(found.map((a) => [a.kind, a.verb, a.ref.file]), [['slack_local', 'brouillon', join(dir, 'slack/C0123456789-x.md')]]);
});

test('a file no transcript claims is journalled for the session the host names, and stays with it', async () => {
  const { dir, journal } = root();
  const trace = createDraftTrace({ dir, journal, attribute: () => ({ sessionId: 'S1' }) });
  trace.start();
  const file = join(dir, 'slack/C0123456789-y.md');
  const settle = () => new Promise((r) => setTimeout(r, 150));
  writeFileSync(file, slackDraft); await settle();
  writeFileSync(file, `${slackDraft}plus\n`); await settle();
  rmSync(file); await settle();
  trace.stop();
  assert.deepEqual(trace.entries().map((e) => [e.event, e.sessionId]), [['created', 'S1'], ['written', 'S1'], ['deleted', 'S1']]);
  assert.equal(trace.eventsFor([], ['S1']).length, 3, 'the session sees it');
  assert.equal(trace.eventsFor([], ['S2']).length, 0, 'another session does not');
});

const claim = (sessionId, path, t) => ({ sessionId, path, at: at(t) });

test('a journalled guess gives way to the session whose own tool call wrote the file', () => {
  const { dir, journal } = root();
  const file = join(dir, 'slack/C0123456789-x.md');
  let claims = [];
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(1)), claims: () => claims });
  trace.record({ path: file, event: 'created', content: slackDraft, sessionId: 'B' });
  assert.equal(trace.eventsFor([], ['B']).length, 1, 'no evidence: the guess holds');
  claims = [claim('A', file, 0)];
  assert.deepEqual(trace.eventsFor([], ['B']), []);
  assert.equal(trace.eventsFor([], ['A']).length, 1);
});

test('the draft stays with the session that created it, and an old write claims nothing', () => {
  const { dir, journal } = root();
  const file = join(dir, 'slack/C0123456789-x.md');
  let t = 3601;
  let claims = [claim('A', file, 0)];
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(t)), claims: () => claims });
  trace.record({ path: file, event: 'created', content: slackDraft, sessionId: 'B' });
  assert.equal(trace.eventsFor([], ['B']).length, 1, 'a write an hour earlier is another draft');
  claims = [claim('A', file, 3600), claim('B', file, 3650)];
  t = 3651; trace.record({ path: file, event: 'written', content: `${slackDraft}plus\n`, sessionId: 'B' });
  assert.deepEqual(trace.eventsFor([], ['B']), []);
});

test('an ambiguous guess is marked unsure, the session that wrote it is not', () => {
  const { dir, journal } = root();
  const file = join(dir, 'slack/C0123456789-x.md');
  let claims = [];
  const trace = createDraftTrace({ dir, journal, now: () => new Date(at(1)), claims: () => claims });
  trace.record({ path: file, event: 'created', content: slackDraft, sessionId: 'B', isAmbiguous: true });
  assert.equal(trace.eventsFor([], ['B'])[0].isUnsure, true);
  claims = [claim('B', file, 0)];
  assert.equal(trace.eventsFor([], ['B'])[0].isUnsure, undefined);
});

test('the watcher journals the session that claims the file, over the guess', async () => {
  const { dir, journal } = root();
  const file = join(dir, 'slack/C0123456789-z.md');
  const trace = createDraftTrace({ dir, journal, attribute: () => ({ sessionId: 'B', isAmbiguous: true }), claims: () => [{ sessionId: 'A', path: file, at: new Date().toISOString() }] });
  trace.start();
  writeFileSync(file, slackDraft); await new Promise((r) => setTimeout(r, 150));
  trace.stop();
  assert.deepEqual(trace.entries().map((e) => [e.sessionId, e.isAmbiguous]), [['A', undefined]]);
});

test('every way a tool call writes a draft file is read as a claim', () => {
  const D = '/h/.local/state/claudar/drafts';
  const bashIn = (command, cwd) => draftsWrittenBy({ name: 'Bash', input: { command } }, cwd);
  const file = `${D}/slack/a.md`;
  assert.deepEqual(draftsWrittenBy({ name: 'Write', input: { file_path: file } }), [file]);
  for (const command of [
    `cat > ${file} <<'EOF'\nx\nEOF`,
    `cat <<'EOF' > ${file}\nx\nEOF`,
    `printf 'x' > ${file}`,
    `echo x >> "${file}"`,
    `echo x | tee ${file} >/dev/null`,
    `cd ${D} && cd slack && echo x > a.md`,
    `D=${D}/slack; echo x > "$D/a.md"`,
    `cp /tmp/x.md ${file}`,
    `mv /tmp/x.md ${file}`,
  ]) assert.deepEqual(bashIn(command), [file], command);
  assert.deepEqual(bashIn('echo x > a.md', `${D}/slack`), [file]);
  for (const command of [`cat ${file}`, `rm ${file}`, `cp ${file} /tmp/x.md`, `echo 'echo x > ${file}'`]) assert.deepEqual(bashIn(command), [], command);
});
