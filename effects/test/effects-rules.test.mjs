import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRules, scopesOf, shareable } from '../server/rules.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'claudar-rules-'));
const made = (dir = folder(), shared = {}) => {
  const sharedFile = join(dir, 'shared.json');
  writeFileSync(sharedFile, JSON.stringify({ rules: [], hiddenGroups: ['approved'], ...shared }));
  return createRules({ file: join(dir, 'effects.json'), sharedFile });
};
const push = { id: 'p', kind: 'machine', group: 'seen/code', object: 'machine:git push -q', family: 'tool:git push', action: 'git push -q' };
const script = { id: 's', kind: 'unknown', group: 'scripts', object: 'unknown:python3 a.py x', family: 'tool:python3', action: 'python3 a.py x' };
const file = { id: 'f', kind: 'outside', group: 'machine/cache', object: `file:${homedir()}/.cache/a/b`, family: `file:${homedir()}/.cache/a/b`, ref: { path: `${homedir()}/.cache/a/b` } };
const draft = { id: 'd', kind: 'slack_local', group: 'seen/messages', object: 'draft:/x', family: 'kind:slack_local' };

test('hide removes and counts, approve and move regroup', () => {
  const rules = made();
  rules.add({ match: 'tool:python3', do: 'hide', label: 'python3' });
  rules.add({ match: 'tool:git push', do: 'approve', label: 'git push' });
  rules.add({ match: 'path:~/.cache/a/', do: 'move', group: 'machine/files', label: 'cache a' });
  const { kept, hidden } = rules.apply([push, script, file, draft]);
  assert.equal(hidden, 1);
  assert.deepEqual(kept.map((a) => [a.id, a.group]), [['p', 'approved'], ['f', 'machine/files'], ['d', 'seen/messages']]);
});

test('the narrowest rule wins, then the personal one', () => {
  const rules = made(folder(), { rules: [{ match: 'tool:python3', do: 'hide', label: 'python3' }, { match: 'tool:git push', do: 'hide', label: 'git push' }] });
  rules.add({ match: 'cmd:python3 a.py', do: 'approve', label: 'a.py' });
  rules.add({ match: 'tool:git push', do: 'approve', label: 'git push' });
  assert.deepEqual(rules.apply([push, script]).kept.map((a) => a.group), ['approved', 'approved']);
  assert.equal(rules.apply([{ ...script, action: 'python3 a.pyc' }]).hidden, 1, 'a prefix is made of whole words');
});

test('a draft is never touched', () => {
  const rules = made();
  rules.add({ match: 'kind:slack_local', do: 'hide', label: 'x' });
  rules.add({ match: 'draft:/x', do: 'hide', label: 'x' });
  assert.equal(rules.apply([draft]).kept.length, 1);
});

test('rules and settings are the owner’s, kept, one per match', () => {
  const dir = folder();
  const first = made(dir);
  assert.equal(first.add({ match: 'tool:herdr', do: 'hide', label: 'herdr' }), true);
  assert.equal(first.add({ match: 'tool:herdr', do: 'approve', label: 'herdr' }), true);
  first.configure({ isAdmin: true });
  assert.deepEqual(made(dir).list().map((r) => [r.match, r.do]), [['tool:herdr', 'approve']]);
  assert.equal(made(dir).config().isAdmin, true);
  assert.equal(statSync(join(dir, 'effects.json')).mode & 0o777, 0o600);
  made(dir).remove('tool:herdr');
  assert.deepEqual(made(dir).list(), []);
});

test('a rule of no known shape is refused', () => {
  const rules = made();
  for (const bad of [{ match: 'x', do: 'hide' }, { match: 'tool:x', do: 'burn' }, { match: 'tool:x', do: 'move', group: 'nowhere' }]) assert.equal(rules.add(bad), false, JSON.stringify(bad));
});

test('the hidden groups are one’s own, else the shipped ones', () => {
  const rules = made();
  assert.deepEqual(rules.config().hiddenGroups, ['approved']);
  rules.configure({ hiddenGroups: ['scripts', 'nowhere'] });
  assert.deepEqual(rules.config().hiddenGroups, ['scripts']);
});

test('a damaged file changes nothing and breaks nothing', () => {
  const dir = folder();
  writeFileSync(join(dir, 'effects.json'), '{oops');
  assert.equal(made(dir).apply([push]).hidden, 0);
});

test('the scopes offered go from this one to all alike', () => {
  assert.deepEqual(scopesOf(script).map((s) => s.match), ['unknown:python3 a.py x', 'cmd:python3 a.py', 'tool:python3']);
  assert.deepEqual(scopesOf(file).map((s) => s.match), [`file:~/.cache/a/b`, 'path:~/.cache/a/']);
});

test('what is published holds no secret, session, host or project name', () => {
  const matches = ['tool:herdr', 'tool:git push', 'cmd:node web/build.mjs', 'cmd:bash install.sh', 'path:~/.cache/', 'cmd:mysql -pS3cret', 'cmd:ssh admin.acme.com', 'cmd:curl api.acme.com/users/x', 'cmd:node /home/a/x.js', 'session:y', 'machine:curl -d token=1 x', 'unknown:x', 'tool:mcp__acme__send', 'tool:| bash', 'path:~/projects/client/', 'path:~/.c', 'path:~/.config/acme-client/', 'file:~/.config/acme/prod-token.env'];
  const shared = shareable(matches.map((match) => ({ match, do: 'hide', label: 'secret label' })));
  assert.deepEqual(shared.map((r) => r.match), ['tool:herdr', 'tool:git push', 'cmd:node web/build.mjs', 'cmd:bash install.sh', 'path:~/.cache/']);
  assert.equal(shared.some((r) => r.label === 'secret label'), false);
});

test('a broad rule never hides or approves what cannot be taken back', () => {
  const rules = made();
  const forced = { ...push, id: 'x', object: 'machine:git push --force', action: 'git push --force', isDanger: true };
  rules.add({ match: 'tool:git push', do: 'hide', label: 'git push' });
  assert.deepEqual(rules.apply([push, forced]).kept.map((a) => [a.id, a.group]), [['x', 'seen/code']]);
  rules.add({ match: 'machine:git push --force', do: 'approve', label: 'this one' });
  assert.equal(rules.apply([forced]).kept[0].group, 'approved', 'named exactly, it may');
});

test('a folder rule covers files outside the project only, and never the home itself', () => {
  const rules = made();
  assert.equal(rules.add({ match: 'path:~/', do: 'hide', label: 'x' }), false);
  assert.equal(rules.add({ match: `path:${homedir()}/`, do: 'hide', label: 'x' }), false);
  assert.equal(rules.add({ match: 'path:/', do: 'hide', label: 'x' }), false);
  assert.equal(rules.add({ match: 'path:~/.c', do: 'hide', label: 'x' }), false);
  rules.add({ match: 'path:~/projects/', do: 'hide', label: 'x' });
  const inside = { id: 'i', kind: 'project', object: 'file:/x', family: 'tool:Edit', ref: { path: `${homedir()}/projects/app/a` } };
  assert.equal(rules.apply([inside]).kept.length, 1);
  assert.deepEqual(scopesOf({ ...file, ref: { path: `${homedir()}/.bashrc` }, family: 'file:x' }).filter((c) => c.match.startsWith('path:')), []);
});

test('a damaged personal file is set aside before anything is written over it', () => {
  const dir = folder();
  writeFileSync(join(dir, 'effects.json'), '{"rules":[');
  made(dir).add({ match: 'tool:herdr', do: 'hide', label: 'herdr' });
  assert.equal(readFileSync(join(dir, 'effects.json.damaged'), 'utf8'), '{"rules":[');
});

test('a body that is not an object is refused, not an error', () => {
  const rules = made();
  assert.equal(rules.add(null), false);
  assert.doesNotThrow(() => rules.configure(null));
});
