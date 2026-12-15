import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { host } from '../../effects/test/host.mjs';
import { depsFrom } from '../deps.mjs';
import { activate } from '../server.mjs';

const deps = await depsFrom((name) => import(host(`server/${name}`)));
const manifest = JSON.parse(readFileSync(new URL('../addon.json', import.meta.url), 'utf8'));

test('the routes answer from the index, empty before a scan, and stop clears the timers', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'flows-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const mod = activate({ dataDir, claudarDir: host('').replace('file://', ''), core: { ...deps, projectsRoot: () => dataDir }, broadcast: () => {} });
  const summary = await mod.routes['GET /summary']({ url: new URL('http://x/summary?from=0&to=99999999999999') });
  assert.deepEqual(summary.json, { summary: [], scan: { running: false, last: null } });
  const runs = await mod.routes['GET /runs']({ url: new URL('http://x/runs?skill=none') });
  assert.deepEqual(runs.json, []);
  mod.stop();
});

test('the manifest names a global panel with its dictionary', () => {
  assert.deepEqual([manifest.id, manifest.scope, manifest.i18n], ['flows', 'global', 'web/i18n.en.json']);
});
