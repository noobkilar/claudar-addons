import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { activate } from '../server.mjs';

const repo = mkdtempSync(join(tmpdir(), 'sb-addon-'));
after(() => rmSync(repo, { recursive: true, force: true }));
const put = (path, text = '') => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); };
mkdirSync(join(repo, '.git'));
put('storybook/.storybook/main.js');
put('storybook/stories/button.stories.js', "import { button } from '../../web/ui.js';\n");
put('storybook/stories/card.stories.js', "import { card } from '../../web/card';\n");
put('storybook/stories/chip.stories.js', "import { chip } from '../../web/chip.js';\n");
for (const f of ['web/ui.js', 'web/card.tsx', 'web/chip.js', 'web/other.js']) put(f);

const story = (id, title, name, file) => [id, { type: 'story', id, title, name, importPath: `./stories/${file}.stories.js` }];
const index = { v: 5, entries: Object.fromEntries([
  story('components-button--plain', 'Components/Button', 'Plain', 'button'),
  story('components-button--primary', 'Components/Button', 'Primary', 'button'),
  story('components-card--plain', 'Components/Card', 'Plain', 'card'),
  story('components-chip--ok', 'Components/Chip', 'Ok', 'chip'),
  ['components-chip--docs', { type: 'docs', id: 'components-chip--docs', title: 'Components/Chip', name: 'Docs', importPath: './stories/chip.stories.js' }],
]) };

const server = createServer((req, res) => res.end(JSON.stringify(index)));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
after(() => server.close());
const url = `http://127.0.0.1:${server.address().port}`;

let calls = 0;
const use = (name, input, isError = false) => {
  const id = `t${calls += 1}`;
  return [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: '', ...(isError && { is_error: true }) }] } },
  ];
};
const edit = (path, isError) => use('Edit', { file_path: join(repo, path) }, isError);
const says = (text) => [{ type: 'assistant', message: { content: [{ type: 'text', text }] } }];

async function list(lines, { config = { url }, session = { cwd: repo } } = {}) {
  const addon = activate({ config, session: () => session, transcriptLines: () => lines });
  const { json } = await addon.routes['GET /list']({ url: new URL('http://x/list?sessionId=s') });
  return json;
}
const idsOf = (json) => json.stories.map((s) => s.id);

test('editing a component lists the stories that import it', async () => {
  const json = await list(edit('web/ui.js'));
  assert.equal(json.url, url);
  assert.equal(json.isUp, true);
  assert.deepEqual(json.stories[0], { id: 'components-button--plain', title: 'Components/Button', name: 'Plain', file: 'storybook/stories/button.stories.js', why: 'edited' });
  assert.deepEqual(idsOf(json), ['components-button--plain', 'components-button--primary']);
});

test('the newest comes first, whether the story file or an extensionless import was written', async () => {
  const json = await list([...edit('storybook/stories/chip.stories.js'), ...edit('web/card.tsx')]);
  assert.deepEqual(idsOf(json), ['components-card--plain', 'components-chip--ok']);
});

test('a story link or story:<id> lists a story as opened', async () => {
  const json = await list([
    ...use('Bash', { command: 'claudar-open story:components-chip--ok' }),
    ...says(`See ${url}/?path=/story/components-card--plain.`),
  ]);
  assert.deepEqual(json.stories.map((s) => [s.id, s.why]), [['components-card--plain', 'opened'], ['components-chip--ok', 'opened']]);
});

test('injected context, tool results, failed edits and unrelated files list nothing', async () => {
  const json = await list([
    { type: 'user', isMeta: true, message: { content: 'story:components-chip--ok' } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'story:components-card--plain' }] } },
    ...says('user-story:components-card--plain'),
    ...edit('web/ui.js', true),
    ...edit('web/other.js'),
    ...use('Read', { file_path: join(repo, 'web/ui.js') }),
  ]);
  assert.deepEqual(json.stories, []);
});

test('a session started outside the repository still finds its Storybook', async () => {
  const json = await list(edit('web/chip.js'), { session: { cwd: tmpdir() } });
  assert.deepEqual(idsOf(json), ['components-chip--ok']);
});

test('an unknown session has no stories', async () => {
  assert.deepEqual(await list(edit('web/ui.js'), { session: null }), { url, isUp: true, stories: [] });
});

test('Storybook down gives an empty list', async () => {
  assert.deepEqual(await list(edit('web/ui.js'), { config: { url: 'http://127.0.0.1:1' } }), { url: 'http://127.0.0.1:1', isUp: false, stories: [] });
});

test('the address defaults to port 6006, and only this machine is asked', async () => {
  assert.equal((await list([], { config: null, session: null })).url, 'http://localhost:6006');
  const json = await list(edit('web/ui.js'), { config: { url: 'https://storybook.example.com/' } });
  assert.deepEqual(json, { url: 'https://storybook.example.com', isUp: false, stories: [] });
});
