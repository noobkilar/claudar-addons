import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutomations, saveRule, validateRule } from '../engine.mjs';

const row = (status, over = {}) => ({ pane: 'w1:p1', sessionId: 's1', title: 'Saved filters', status, subject: { key: 'ticket:ABC-7' }, ...over });

function setup(rules, { now = () => 1_000_000 } = {}) {
  const done = [];
  const actions = {
    start: async (a, ctx) => done.push(['start', a.repo, a.prompt, ctx.sessionId]),
    prompt: async (a, ctx) => done.push(['prompt', ctx.pane, a.prompt]),
    notify: async (a, ctx) => done.push(['notify', a.text, ctx.title]),
  };
  const auto = createAutomations({ rules, actions, now, lastReplyOf: () => 'All tests pass. MR opened.' });
  return { auto, done };
}

test('turn_end fires when a session goes from working to idle', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'turn_end', subjectKey: 'ticket:ABC-7' }, then: { action: 'start', repo: 'qa', prompt: 'Review {{title}}: {{lastReply}}' } }]);
  await auto.onRows([row('working')]);
  assert.deepEqual(done, []);
  await auto.onRows([row('idle')]);
  assert.deepEqual(done, [['start', 'qa', 'Review Saved filters: All tests pass. MR opened.', 's1']]);
});

test('a rule for another subject does not fire', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'turn_end', subjectKey: 'ticket:ABC-9' }, then: { action: 'notify', text: 'x' } }]);
  await auto.onRows([row('working')]);
  await auto.onRows([row('done')]);
  assert.deepEqual(done, []);
});

test('blocked fires on entering blocked', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'blocked' }, then: { action: 'notify', text: 'attend' } }]);
  await auto.onRows([row('working')]);
  await auto.onRows([row('blocked')]);
  assert.deepEqual(done, [['notify', 'attend', 'Saved filters']]);
});

test('reply_matches fires once the turn ends with a matching reply', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'reply_matches', pattern: 'MR opened' }, then: { action: 'prompt', prompt: 'Lance /review-qa' } }]);
  await auto.onRows([row('working')]);
  await auto.onRows([row('idle')]);
  assert.deepEqual(done, [['prompt', 'w1:p1', 'Lance /review-qa']]);
});

test('a once rule disables itself after firing', async () => {
  const rules = [{ id: 'r1', isEnabled: true, once: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }];
  const { auto, done } = setup(rules);
  for (const s of ['working', 'idle', 'working', 'idle']) await auto.onRows([row(s)]);
  assert.equal(done.length, 1);
  assert.equal(rules[0].isEnabled, false);
});

test('no rule fires more than 10 times an hour', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }]);
  for (let i = 0; i < 30; i++) await auto.onRows([row(i % 2 ? 'idle' : 'working')]);
  assert.equal(done.length, 10);
});

test('a session never triggers a turn_end rule on its keep-alive ping', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }]);
  auto.ignoreNextTurn('s1');
  await auto.onRows([row('working')]);
  await auto.onRows([row('idle')]);
  assert.deepEqual(done, []);
});

test('validateRule refuses an unknown action or event', () => {
  assert.throws(() => validateRule({ when: { event: 'rm' }, then: { action: 'notify', text: 'x' } }));
  assert.throws(() => validateRule({ when: { event: 'turn_end' }, then: { action: 'shell', command: 'rm' } }));
  assert.equal(validateRule({ name: 'n', when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }).isEnabled, true);
});

test('start and prompt rules must name a session or a subject', () => {
  assert.throws(() => validateRule({ when: { event: 'turn_end' }, then: { action: 'start', prompt: 'x' } }));
  assert.throws(() => validateRule({ when: { event: 'turn_end' }, then: { action: 'prompt', prompt: 'x' } }));
  assert.ok(validateRule({ when: { event: 'turn_end', subjectKey: 'ticket:ABC-7' }, then: { action: 'start', prompt: 'x' } }));
  assert.ok(validateRule({ when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }));
});

test('a session an automation started triggers only rules that name its subject', async () => {
  const { auto, done } = setup([
    { id: 'any', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } },
    { id: 'sub', isEnabled: true, when: { event: 'turn_end', subjectKey: 'ticket:ABC-7' }, then: { action: 'notify', text: 'y' } },
  ]);
  auto.markStarted('w9:p9');
  await auto.onRows([row('working', { pane: 'w9:p9', sessionId: 's9' })]);
  await auto.onRows([row('idle', { pane: 'w9:p9', sessionId: 's9' })]);
  assert.deepEqual(done.map((d) => d[1]), ['y']);
});

test('the turn an automation prompted never triggers a rule', async () => {
  const rules = [{ id: 'r1', isEnabled: true, when: { event: 'turn_end', sessionId: 's1' }, then: { action: 'prompt', prompt: 'encore' } }];
  const done = [];
  let auto;
  auto = createAutomations({ rules, now: () => 1, lastReplyOf: () => '', actions: { prompt: async (a, ctx) => done.push(ctx.sessionId) } });
  for (const s of ['working', 'idle', 'working', 'idle']) await auto.onRows([row(s)]);
  assert.deepEqual(done, ['s1']);
});

test('a rule at its hourly cap switches itself off and says so', async () => {
  const fired = [];
  const rules = [{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }];
  const auto = createAutomations({ rules, now: () => 1, lastReplyOf: () => '', actions: { notify: async () => {} }, onFired: (e) => fired.push(e) });
  for (let i = 0; i < 30; i++) await auto.onRows([row(i % 2 ? 'idle' : 'working')]);
  assert.equal(rules[0].isEnabled, false);
  assert.ok(fired.some((e) => e.capped));
});

test('all rules together fire at most 30 times an hour', async () => {
  const rules = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }));
  const { auto, done } = setup(rules);
  for (let i = 0; i < 40; i++) await auto.onRows([row(i % 2 ? 'idle' : 'working')]);
  assert.equal(done.length, 30);
});

test('rows seen while the addon was off fire nothing once it is back on', async () => {
  const { auto, done } = setup([{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }]);
  await auto.onRows([row('working')]);
  auto.observe([row('idle')]);
  await auto.onRows([row('idle')]);
  assert.deepEqual(done, []);
});

async function delivered(prompt, reply, action = 'prompt') {
  const sent = [];
  const rules = [{ id: 'r1', isEnabled: true, when: { event: 'turn_end', sessionId: 's1' }, then: { action, prompt } }];
  const auto = createAutomations({ rules, actions: { [action]: async (a) => sent.push(a.prompt) }, now: () => 1_000_000, lastReplyOf: () => reply });
  await auto.onRows([row('working')]);
  await auto.onRows([row('idle')]);
  return sent[0];
}

test('a delivered message never opens a shell, a command or a mode the rule did not spell out', async () => {
  for (const [prompt, reply] of [
    ['{{lastReply}}', '!touch x'],
    ['{{lastReply}}', '  \n!touch x'],
    ['{{lastReply}}', '\u0008!touch x'],
    ['{{lastReply}}', '# remember this'],
    ['{{lastReply}}', '& run it elsewhere'],
    ['/{{lastReply}}', 'exit'],
    ['!ls', 'ok'],
  ]) {
    for (const action of ['prompt', 'start']) assert.match(await delivered(prompt, reply, action), /^Automatisme :\n/, `${JSON.stringify(prompt)} ${JSON.stringify(reply)} ${action}`);
  }
});

test('a command written in the rule and ordinary text are delivered as they are', async () => {
  assert.equal(await delivered('/review-qa {{title}}', 'ok'), '/review-qa Saved filters');
  assert.equal(await delivered('/compact', 'ok'), '/compact');
  assert.equal(await delivered('Résume : {{lastReply}}', '!x'), 'Résume : !x');
  assert.equal(await delivered('{{lastReply}}', 'MR opened.\n!not first'), 'MR opened.\n!not first');
});

const closing = (then, over = {}) => ({ id: 'c1', isEnabled: true, when: { event: 'session_closed' }, then, ...over });
const bothSteps = [{ action: 'prompt', prompt: 'Summarise {{title}}' }, { action: 'notify', text: '{{title}} closed: {{lastReply}}' }];

test('closing lists the prompt steps first and runs the others once the tab is gone', async () => {
  const { auto, done } = setup([closing(bothSteps)]);
  assert.deepEqual(auto.beginClose(row('idle')), ['Summarise Saved filters']);
  assert.deepEqual(done, []);
  await auto.endClose(row('idle'));
  assert.deepEqual(done, [['notify', 'Saved filters closed: All tests pass. MR opened.', 'Saved filters']]);
  await auto.endClose(row('idle'));
  assert.equal(done.length, 1);
});

test('a once rule still runs its after-close steps, and asking to close twice counts once', async () => {
  const rules = [closing(bothSteps, { once: true })];
  const { auto, done } = setup(rules);
  assert.deepEqual(auto.beginClose(row('idle')), ['Summarise Saved filters']);
  assert.deepEqual(auto.beginClose(row('idle')), ['Summarise Saved filters']);
  assert.equal(rules[0].isEnabled, true);
  await auto.endClose(row('idle'));
  assert.equal(rules[0].isEnabled, false);
  assert.equal(done.length, 1);
  assert.equal(auto.log().length, 1);
});

test('a cancelled close runs nothing', async () => {
  const { auto, done } = setup([closing(bothSteps)]);
  auto.beginClose(row('idle'));
  auto.cancelClose('s1');
  await auto.endClose(row('idle'));
  assert.deepEqual(done, []);
});

test('a pending close survives a restart', async () => {
  const pending = {};
  const rules = [closing([{ action: 'notify', text: 'bye' }])];
  const make = (done, store) => createAutomations({ rules, pending: store, lastReplyOf: () => '', actions: { notify: async (a) => done.push(a.text) } });
  make([], pending).beginClose(row('idle'));
  const done = [];
  await make(done, JSON.parse(JSON.stringify(pending))).endClose(row('idle'));
  assert.deepEqual(done, ['bye']);
});

test('steps run in order and the first failure stops the rest', async () => {
  const done = [];
  const rules = [{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: [{ action: 'notify', text: 'a' }, { action: 'start', prompt: 'b' }, { action: 'notify', text: 'c' }] }];
  const auto = createAutomations({ rules, lastReplyOf: () => '', actions: { notify: async (a) => done.push(a.text), start: async () => { throw new Error('boom'); } } });
  await auto.onRows([row('working')]);
  await auto.onRows([row('idle')]);
  assert.deepEqual(done, ['a']);
  assert.equal(auto.log()[0].error, 'boom');
});

test('a closing session fires no turn_end rule', async () => {
  const done = [];
  const rules = [{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }];
  const auto = createAutomations({ rules, lastReplyOf: () => '', isClosing: (id) => id === 's1', actions: { notify: async () => done.push(1) } });
  await auto.onRows([row('working')]);
  await auto.onRows([row('idle')]);
  assert.deepEqual(done, []);
});

test('a close rule needs no scope, and several prompts are refused elsewhere', () => {
  const prompts = [{ action: 'prompt', prompt: 'a' }, { action: 'prompt', prompt: 'b' }];
  assert.equal(validateRule({ when: { event: 'session_closed' }, then: prompts }).then.length, 2);
  assert.ok(validateRule({ when: { event: 'session_closed' }, then: { action: 'start', prompt: 'x' } }));
  assert.throws(() => validateRule({ when: { event: 'turn_end', sessionId: 's1' }, then: prompts }));
  assert.throws(() => validateRule({ when: { event: 'turn_end' }, then: [] }));
  assert.throws(() => validateRule({ when: { event: 'turn_end' }, then: Array(6).fill({ action: 'notify', text: 'x' }) }));
});

const turns = async (auto, count, over) => {
  for (let i = 0; i < count; i++) for (const status of ['working', 'idle']) await auto.onRows([row(status, over)]);
};
const failing = () => ({ notify: async () => { throw new Error('boom'); } });
const onceRule = (over = {}) => ({ id: 'r1', isEnabled: true, once: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' }, ...over });

test('a once rule whose action fails stays on until a fire succeeds', async () => {
  let isBroken = true;
  const rules = [onceRule()];
  const auto = createAutomations({ rules, now: () => 1, lastReplyOf: () => '', actions: { notify: async () => { if (isBroken) throw new Error('boom'); } } });
  await turns(auto, 1);
  assert.equal(rules[0].isEnabled, true);
  assert.equal(rules[0].lastError, 'boom');
  isBroken = false;
  await turns(auto, 2);
  assert.equal(rules[0].isEnabled, false);
  assert.equal(rules[0].stopped.reason, 'once');
  assert.equal(rules[0].lastError, undefined);
  assert.equal(auto.log().length, 2);
});

test('a once rule that keeps failing is stopped by the hourly cap, with the error as the reason', async () => {
  const rules = [onceRule()];
  const auto = createAutomations({ rules, now: () => 1, lastReplyOf: () => '', actions: failing() });
  await turns(auto, 15);
  assert.equal(auto.log().length, 10);
  assert.equal(rules[0].isEnabled, false);
  assert.equal(rules[0].stopped.reason, 'error');
  assert.equal(rules[0].lastError, 'boom');
});

test('a once rule still running is not fired again', async () => {
  let release;
  const done = [];
  const auto = createAutomations({ rules: [onceRule()], lastReplyOf: () => '', actions: { notify: () => new Promise((resolve) => { done.push(1); release = resolve; }) } });
  await auto.onRows([row('working'), row('working', { sessionId: 's2', pane: 'w2' })]);
  const first = auto.onRows([row('idle')]);
  await auto.onRows([row('idle', { sessionId: 's2', pane: 'w2' })]);
  release();
  await first;
  assert.equal(done.length, 1);
});

test('a once close rule stays on when its after-close action fails or the close is cancelled', async () => {
  const rules = [closing(bothSteps, { once: true })];
  const auto = createAutomations({ rules, lastReplyOf: () => '', actions: failing() });
  auto.beginClose(row('idle'));
  auto.cancelClose('s1');
  assert.equal(rules[0].isEnabled, true);
  auto.beginClose(row('idle'));
  await auto.endClose(row('idle'));
  assert.equal(rules[0].isEnabled, true);
  assert.equal(rules[0].lastError, 'boom');
});

test('a once close rule waiting on one closing session is not given to a second one', () => {
  const auto = createAutomations({ rules: [closing(bothSteps, { once: true })], lastReplyOf: () => '', isClosing: (id) => id === 's1', actions: {} });
  auto.beginClose(row('idle'));
  assert.deepEqual(auto.beginClose(row('idle', { sessionId: 's2' })), []);
});

test('a capped rule says so, and until when', async () => {
  let at = 1_000_000;
  const rules = [{ id: 'r1', isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }];
  const { auto, done } = setup(rules, { now: () => at });
  await turns(auto, 9);
  assert.equal(auto.cappedUntil('r1'), null);
  await turns(auto, 1);
  assert.deepEqual(rules[0].stopped, { reason: 'capped', at: new Date(at).toISOString() });
  assert.equal(auto.cappedUntil('r1'), new Date(at + 3_600_000).toISOString());
  rules[0].isEnabled = true;
  await turns(auto, 1);
  assert.equal(done.length, 10);
  at += 3_600_000;
  assert.equal(auto.cappedUntil('r1'), null);
});

test('the cap across every rule also reports when it lifts', async () => {
  const rules = Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, isEnabled: true, when: { event: 'turn_end' }, then: { action: 'notify', text: 'x' } }));
  const { auto } = setup(rules);
  await turns(auto, 8);
  assert.equal(auto.cappedUntil('new'), new Date(1_000_000 + 3_600_000).toISOString());
});

test('saving a rule keeps why it stopped only while it stays off', () => {
  const stopped = { reason: 'once', at: 'x' };
  const rules = [{ ...validateRule(onceRule({ id: 'aaaaaaaa' })), isEnabled: false, stopped, lastError: 'boom' }];
  const edited = saveRule(rules, { ...rules[0], name: 'other' });
  assert.equal(rules.length, 1);
  assert.equal(edited.name, 'other');
  assert.deepEqual(edited.stopped, stopped);
  assert.equal(edited.lastError, undefined);
  assert.equal(saveRule(rules, { ...edited, isEnabled: true }).stopped, undefined);
  saveRule(rules, onceRule({ id: undefined }));
  assert.equal(rules.length, 2);
});

test('a rule scoped to a repo fires only in that repo', async () => {
  const done = [];
  const auto = createAutomations({
    rules: [{ id: 'r1', isEnabled: true, when: { event: 'turn_end', repo: 'api' }, then: { action: 'notify', text: 'x' } }],
    lastReplyOf: () => '', repoOf: (cwd) => cwd?.split('/').pop(), actions: { notify: async (a, ctx) => done.push(ctx.sessionId) },
  });
  await turns(auto, 1, { cwd: '/p/web', sessionId: 's1' });
  await turns(auto, 1, { cwd: '/p/api', sessionId: 's2' });
  await turns(auto, 1, { cwd: undefined, sessionId: 's3' });
  assert.deepEqual(done, ['s2']);
});

test('a repo is a scope for a start or prompt rule, and its own children do not fire it', async () => {
  const rule = validateRule({ when: { event: 'turn_end', repo: 'api' }, then: { action: 'start', prompt: 'x', title: 'Review' } });
  assert.equal(rule.when.repo, 'api');
  assert.equal(rule.then[0].title, 'Review');
  const done = [];
  const auto = createAutomations({ rules: [rule], lastReplyOf: () => '', repoOf: () => 'api', actions: { start: async (a) => done.push(a.title) } });
  auto.markStarted('w9');
  await turns(auto, 1, { pane: 'w9' });
  assert.deepEqual(done, []);
  await turns(auto, 1);
  assert.deepEqual(done, ['Review']);
});
