import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildText, lagOf, lineOf, panelOf, plainLine } from '../web/lib.js';

const idle = { state: 'idle', lastError: null, exitCode: null };
const layer = (over) => ({ kind: 'source', label: 'Web', installed: { build: '8' }, latest: { build: '10' }, behind: 2, catchUp: null, ...over });
const status = ({ layers = {}, session = {}, run = idle } = {}) => ({ sources: [], notices: [], canRun: true, run, layers, sessions: { s1: { title: 'One', layers: Object.keys(layers), staleLayers: [], canUpdate: false, isRunOwn: false, ...session } } });
const line = (options) => lineOf({ status: status(options), sessionId: 's1' });

test('nothing due, or nothing known: an empty line', () => {
  const empty = { chips: [], buttons: [], isRunDisabled: false, holdsRelaunch: false };
  assert.deepEqual(lineOf({ status: null, sessionId: 's1' }), empty);
  assert.deepEqual(line({ layers: { a: layer({ behind: 0 }), b: layer({ behind: null }) }, session: { canUpdate: true } }), empty);
});

test('each layer behind has its chip; only a team layer that can be updated has the button', () => {
  const project = layer({ kind: 'project', label: 'api', behind: 1, catchUp: 'git pull --ff-only' });
  const alone = line({ layers: { p: project }, session: { canUpdate: true } });
  assert.deepEqual([alone.chips.map((c) => c.text), alone.buttons, alone.holdsRelaunch], [['Projet api : 1 build en retard'], [], false]);
  assert.match(alone.chips[0].title, /git pull --ff-only/);
  const both = line({ layers: { a: layer(), p: project }, session: { canUpdate: true } });
  assert.deepEqual([both.chips.map((c) => c.text), both.buttons, both.holdsRelaunch], [['Couche Web : 2 builds en retard', 'Projet api : 1 build en retard'], ['script', 'run'], true]);
  assert.deepEqual(line({ layers: { a: layer() } }).buttons, []);
});

test('a run: its own session follows it, another one waits', () => {
  const run = { ...idle, state: 'running' };
  const own = line({ layers: { a: layer() }, session: { canUpdate: true, isRunOwn: true }, run });
  assert.deepEqual([own.chips[0].tone, own.buttons, own.holdsRelaunch], ['info', ['log'], true]);
  assert.equal(line({ layers: { a: layer() }, session: { canUpdate: true }, run }).isRunDisabled, true);
  const failed = line({ layers: { a: layer() }, session: { canUpdate: true, isRunOwn: true }, run: { state: 'failed', lastError: null, exitCode: 1 } });
  assert.deepEqual([failed.chips.at(-1).text, failed.buttons], ['La mise à jour a échoué : code 1', ['log', 'script', 'retry']]);
});

test('the panel puts the layers of the session first, then the most behind', () => {
  const layers = { a: layer(), b: layer({ label: 'B', behind: 1 }), c: layer({ label: 'C', behind: 5 }) };
  const view = panelOf({ status: { ...status({ layers, session: { layers: ['a'], staleLayers: ['Web', 'B'] } }), sources: [{ key: 'source', error: 'why' }] }, sessionId: 's1' });
  assert.deepEqual([view.own.map((l) => l.key), view.others.map((l) => l.key), view.stale, view.errors], [['a'], ['c', 'b'], [{ id: 's1', title: 'One', reason: 'Web, B' }], ['why']]);
});

test('builds and lag are worded, an unknown one is said unknown', () => {
  assert.equal(buildText(layer()), 'build 8 → 10');
  assert.equal(buildText(layer({ latest: null })), 'build 8');
  assert.equal(buildText(layer({ installed: null, latest: null })), null);
  assert.deepEqual([layer(), layer({ behind: 0 }), layer({ behind: null }), layer({ kind: 'personal' }), layer({ installed: null })].map((l) => lagOf(l).text), ['2 builds en retard', 'à jour', 'inconnu', 'suivi', 'au moins 2 builds en retard']);
});

test('a line of the log loses its colours and keeps its last redraw', () => {
  assert.equal(plainLine('10%\r\u001b[32m100%\u001b[0m\r'), '100%');
});

test('every French sentence has its English', () => {
  const dictionary = JSON.parse(readFileSync(new URL('../web/i18n.en.json', import.meta.url), 'utf8'));
  const source = ['../web.js', '../web/lib.js', '../source.mjs'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
  const quoted = [...source.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1]).filter((text) => /[À-ÿ’«]/.test(text) && !/^[\s:]*$/.test(text));
  assert.ok(quoted.length > 15);
  assert.deepEqual(quoted.filter((text) => !Object.hasOwn(dictionary, text)), []);
});
