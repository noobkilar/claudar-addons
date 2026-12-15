import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameSlack, slackWritable } from '../server/slacktext.mjs';

const names = new Map([['U0AAAAAAA1', 'Ada Lovelace'], ['C0BBBBBBB2', 'release-team'], ['U0CCCCCCC3', 'Ada Lovelace Jr']]);
const nameOf = (id) => names.get(id) ?? null;
const named = (e) => { const [out] = [structuredClone(e)]; nameSlack([out], nameOf); return out; };
const local = (to, text) => ({ kind: 'slack_local', to, toId: 'C0BBBBBBB2', text, ref: { channelId: 'C0BBBBBBB2' } });
const ID = /[UCDGW]0[A-Z0-9]{8}/;

test('a channel and a person show their full names', () => {
  const e = named(local('C0BBBBBBB2', 'salut <@U0AAAAAAA1>, voir <#C0BBBBBBB2|rel> <!here>'));
  assert.equal(e.to, '#release-team');
  assert.equal(e.text, 'salut @Ada Lovelace, voir #release-team <!here>');
  assert.equal(e.rawText, 'salut <@U0AAAAAAA1>, voir <#C0BBBBBBB2|rel> <!here>');
  assert.equal(named({ ...local('U0AAAAAAA1', ''), toId: 'U0AAAAAAA1' }).to, 'Ada Lovelace');
});

test('an unknown id is never shown', () => {
  const e = named({ kind: 'slack_message', to: 'D0ZZZZZZZ9', toId: 'D0ZZZZZZZ9', text: '<@U0ZZZZZZZ8> et <@U0YYYYYYY7> dans <#C0XXXXXXX6>', ref: {} });
  assert.equal(e.to, 'destinataire inconnu');
  assert.equal(e.text, '@personne inconnue et @personne inconnue 2 dans #canal inconnu');
  assert.equal(named(local('C0XXXXXXX6', '')).to, 'canal inconnu');
  assert.doesNotMatch(JSON.stringify([e.to, e.text]), ID);
});

test('a name written by the session in the file is kept, a channel gets no second #', () => {
  assert.equal(named(local('#release-team', '')).to, '#release-team');
  assert.equal(named(local('Grace Hopper', '')).to, 'Grace Hopper');
  assert.equal(named(local('Grace', '<@U0ZZZZZZZ8|grace.h>')).text, '@grace.h');
});

test('the edited text goes back to the exact markup', () => {
  const raw = '<@U0AAAAAAA1> <@U0CCCCCCC3> <#C0BBBBBBB2|rel> <@U0ZZZZZZZ8> <@U0YYYYYYY7>';
  const shown = named(local('x', raw)).text;
  assert.equal(slackWritable(shown, raw, nameOf), raw);
  assert.equal(slackWritable(`merci ${shown}`, raw, nameOf), `merci ${raw}`);
  assert.equal(slackWritable('@Personne Ajoutée', raw, nameOf), '@Personne Ajoutée');
});

test('the other fields of a Slack action carry no id', () => {
  const e = named({ kind: 'other', call: { name: 'mcp__claude_ai_Slack__slack_add_reaction', input: { channel_id: 'C0BBBBBBB2', user: 'U0ZZZZZZZ8' } }, title: 'Slack › slack_add_reaction', text: 'channel_id: C0BBBBBBB2 · user: U0ZZZZZZZ8', detail: 'channel_id: C0BBBBBBB2', output: 'error U0AAAAAAA1' });
  assert.equal(e.text, 'channel_id: #release-team · user: personne inconnue');
  assert.deepEqual([e.detail, e.output], ['channel_id: #release-team', 'error Ada Lovelace']);
  assert.doesNotMatch(JSON.stringify(e.call.input), ID);
  assert.equal(named({ kind: 'machine', text: 'C0BBBBBBB2' }).text, 'C0BBBBBBB2', 'not Slack, not touched');
});
