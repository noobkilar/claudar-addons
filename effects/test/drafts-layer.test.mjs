import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { layerAddons, readManifest } = await import(host('server/installed.mjs'));
const { writeClaudarLayer } = await import(host('server/claudar-layer.mjs'));

const addon = fileURLToPath(new URL('..', import.meta.url));

function layer({ isOn }) {
  const { manifest, error } = readManifest(addon);
  assert.equal(error, undefined);
  const installed = [{ id: manifest.id, dir: addon, manifest, error: null }];
  const { pluginDir, leftOut } = writeClaudarLayer({ dir: mkdtempSync(join(tmpdir(), 'effects-layer-')), addons: layerAddons({ installed, isOn: () => isOn }) });
  assert.deepEqual(leftOut, []);
  return {
    rules: readFileSync(join(pluginDir, 'hooks', 'addons-session-start.json'), 'utf8'),
    hasSkill: existsSync(join(pluginDir, 'skills', 'effects-drafts', 'SKILL.md')),
  };
}

test('a session gets the drafts rule and skill while Effects is on', () => {
  const { rules, hasSkill } = layer({ isOn: true });
  assert.match(rules, /claudar:effects-drafts/);
  assert.match(rules, /Nothing leaves until the developer clicks/);
  assert.equal(hasSkill, true);
});

test('with Effects off a session gets neither', () => {
  const { rules, hasSkill } = layer({ isOn: false });
  assert.doesNotMatch(rules, /effects-drafts/);
  assert.equal(hasSkill, false);
});
