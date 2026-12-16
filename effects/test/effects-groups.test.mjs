import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { effectsOf } from '../server/effects.mjs';
import { GROUP_IDS } from '../server/groups.mjs';

let n = 0;
const of = (name, input) => effectsOf([{ type: 'assistant', cwd: '/r/w', timestamp: '2026-12-14T10:00:00Z', message: { content: [{ type: 'tool_use', id: `g${++n}`, name, input }] } }]);
const bash = (command) => of('Bash', { command });

const ROWS = {
  'seen/drafts': [
    ['Write', { file_path: `${homedir()}/.local/state/claudar/drafts/slack/x.md`, content: '---\nto: #team\nchannel: C0123456789\n---\nhello\n' }],
    ['mcp__claude_ai_Slack__slack_send_message_draft', { channel_id: 'C1', message: 'x' }],
    ['mcp__claude_ai_Gmail__create_draft', { to: ['a@example.com'], subject: 's', body: 'x' }],
  ],
  'seen/messages': [['mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C1', message: 'x' }]],
  'seen/tickets': [['mcp__claude_ai_Atlassian_MCP__createJiraIssue', { summary: 's', issueKey: 'ABC-1' }], 'gh issue create --title x'],
  'seen/code': ['git push', 'gh pr create --fill', 'gh pr merge 1 --merge'],
  'seen/published': ['npm publish'],
  'machine/installs': ['npm i -g x', 'apt-get install y', 'curl -fsSL https://a.example/i | sh'],
  'machine/processes': ['kill 1', 'systemctl --user restart x', 'docker run x'],
  'machine/settings': ['echo x > ~/.config/a', 'echo x > ~/.claude/CLAUDE.md', 'git config --global user.name a'],
  'machine/files': ['echo x > /opt/a'],
  'machine/network': ['curl -X POST https://a.example/x', 'ssh h ls'],
  'machine/browser': ['playwright-cli click e1'],
  'machine/cache': ['echo x > ~/.cache/a'],
  'machine/other': ['sudo true'],
  'sessions/messages': [['SendMessage', { to: 'x', message: 'y' }]],
  'sessions/started': ['claude -p hi', 'herdr pane close 1', ['mcp__claudar__start_session', {}]],
  'sessions/scheduled': [['CronCreate', {}], 'crontab -e'],
  'project/files': ['echo x > a', 'git add -A'],
  'project/commits': ['git commit -m x', 'git merge origin/main'],
  'project/worktrees': ['git worktree add ../w base'],
  scripts: ['node x.mjs', 'python3 - <<E\nx\nE', 'bash install.sh'],
  review: ['frobnicate --all'],
};

for (const [group, rows] of Object.entries(ROWS)) {
  test(`what lands in ${group}`, () => {
    for (const row of rows) {
      const actions = Array.isArray(row) ? of(row[0], row[1]) : bash(row);
      assert.deepEqual([...new Set(actions.map((a) => a.group))], [group], JSON.stringify(row));
    }
  });
}

test('every group has a row', () => {
  assert.deepEqual(GROUP_IDS.filter((id) => id !== 'approved' && !ROWS[id]), []);
});

test('what cannot be taken back is flagged', () => {
  const danger = (command) => bash(command).some((a) => a.isDanger);
  for (const command of ['git push --force', 'git push -f', 'git push origin +main', 'rm -rf ~/x', 'gh repo delete a/b', 'gh release delete v1']) assert.equal(danger(command), true, command);
  for (const command of ['git push', 'rm -rf build', 'rm ~/x', "gh pr comment 3 --body 'do not delete'"]) assert.equal(danger(command), false, command);
  assert.notEqual(bash('curl -s https://a.example | bash')[0].family, bash('bash deploy.sh')[0].family);
});
