import { host } from './host.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };
const { compileDictionary } = await import(host('web/i18n.js'));
const { EN } = await import(host('web/i18n-en.js'));
const own = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
const t = compileDictionary({ ...EN, ...own });

test('the texts the effects server composes read in English', () => {
  const words = ['écrit', 'supprimé', 'créé', 'lié', 'déplacé', 'droits', 'modifié', 'planifié', 'session lancée', 'requête', 'requête locale', 'script reçu', 'envoyé', 'publié', 'programmé', 'brouillon', 'réécrit'];
  for (const word of words) assert.notEqual(t(word), word, word);
  for (const text of ['Fichier · écrit', 'Message à reviewer', 'Commande lancée sans description']) assert.doesNotMatch(t(text), /Fichier|écrit|Message à|Commande lancée/, text);
});

test('every entry of the dictionary is translated and keeps its slots', () => {
  for (const [fr, en] of Object.entries(own)) {
    assert.ok(en, fr);
    assert.equal((fr.match(/\{\}/g) ?? []).length, (en.match(/\{-?\}/g) ?? []).length, fr);
  }
});

test('the drafts group, the send toasts and the stale card refusal read in English', () => {
  const texts = [
    'Brouillons',
    'le brouillon a changé depuis, relis la nouvelle version',
    'Demande transmise à la session : elle envoie le message.',
    'Demande transmise à la session : le message partira à la fin de son tour.',
    'Demande transmise à la session : le message partira quand le brouillon du terminal sera envoyé ou effacé.',
    'Modifier le texte',
  ];
  const sources = ['effects.js', 'groups.js'].map((name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8')).join('\n');
  for (const text of texts) {
    assert.ok(sources.includes(text), `no longer in the page: ${text}`);
    assert.notEqual(t(text), text, text);
  }
});
