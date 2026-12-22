import { host } from './host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };
const { compileDictionary } = await import(host('web/i18n.js'));
const { EN } = await import(host('web/i18n-en.js'));
const { readManifest } = await import(host('server/installed.mjs'));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { manifest } = readManifest(new URL('..', import.meta.url).pathname, { isShipped: true });
const setting = manifest.settings?.find((s) => s.key === 'jiraNewTicket');

test('a new Jira ticket is a draft unless the developer chooses direct', () => {
  assert.deepEqual([setting?.type, setting?.options, setting?.default], ['choice', ['draft', 'direct'], 'draft']);
});

test('the setting reads in English', () => {
  const t = compileDictionary({ ...EN, ...JSON.parse(read('web/i18n.en.json')) });
  for (const text of [setting.label, setting.help]) assert.notEqual(t(text), text, text);
});

test('the rule and the skill read the same setting', () => {
  for (const path of ['rules/drafts.md', 'skills/effects-drafts/SKILL.md']) {
    const text = read(path);
    for (const word of ['addons.effects.jiraNewTicket', '`direct`', 'profile.json']) assert.ok(text.includes(word), `${path}: ${word}`);
  }
});
