import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { host } from '../../effects/test/host.mjs';

const { boot, write, SID } = await import(host('test/addons-api-rig.mjs'));
const ADDON = fileURLToPath(new URL('..', import.meta.url));

let rig;
before(async () => {
  rig = await boot();
  write(rig.home, { '.config/claudar/profile.json': { browser: { base: 'http://localhost:8087' } } });
  cpSync(ADDON, join(rig.addons, 'browser'), { recursive: true });
  await rig.start();
});
after(async () => { await rig?.close(); });

const cli = (...args) => new Promise((resolve) => execFile(process.execPath, [join(ADDON, 'bin/claudar-open'), ...args], { env: { ...rig.env, CLAUDE_CODE_SESSION_ID: SID }, cwd: rig.root }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));

test('claudar-open shows a path on the profile base, and the page is listed for its session', async () => {
  const opened = await cli('/employees', '--title', 'Liste', '--note', 'le bouton en bas');
  assert.equal(opened.code, 0, opened.stderr);
  assert.match(opened.stdout, /shown in Claudar: http:\/\/localhost:8087\/employees/);
  const { pages } = (await rig.req('GET', `/x/browser/pages?sessionId=${SID}`)).json;
  assert.equal(pages.length, 1);
  assert.deepEqual([pages[0].url, pages[0].title, pages[0].note], ['http://localhost:8087/employees', 'Liste', 'le bouton en bas']);
});

test('a target Claudar cannot open exits 2 with the reason', async () => {
  const refused = await cli('story:a');
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /browser\.storybook/);
});

test('another session sees none of it, and a bad session id lists nothing', async () => {
  assert.deepEqual((await rig.req('GET', '/x/browser/pages?sessionId=99999999-2222-3333-4444-555555555555')).json.pages, []);
  assert.deepEqual((await rig.req('GET', '/x/browser/pages?sessionId=../x')).json.pages, []);
});
