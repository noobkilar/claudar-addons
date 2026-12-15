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
