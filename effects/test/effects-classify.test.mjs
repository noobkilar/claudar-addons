import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { classifyCommand, classifyTool } from '../server/classify.mjs';
import { simpleCommandsOf } from '../server/shell.mjs';

const ctx = { cwd: '/r/w', roots: ['/r/w'], isSubagent: (to) => to === 'reviewer' };
const findings = (command, shared = { ...ctx }) => simpleCommandsOf(command).flatMap((c) => classifyCommand(c, shared));
const kinds = (command) => findings(command).map((f) => f.kind);

const CASES = {
  '': ['grep -r x .', 'cat a | head -3', 'ls ~', 'git status', 'git log --oneline', 'git -C /x diff', 'gh pr view 1', 'gh api repos/a/b', 'systemctl --user is-active x',
    'curl -s http://127.0.0.1:1/', 'curl -sS https://example.com/x', 'rtk config', 'mktemp -d', 'cd /x', 'echo hi', 'rm -rf /tmp/a', 'echo x > /tmp/a', 'sed -n 1,3p a', 'find . -name x',
    'npm ls -g', 'docker ps', 'playwright-cli snapshot', 'playwright-cli screenshot', 'herdr pane list', 'node --version', 'claude --version', 'export A=1', 'sleep 1', 'gh auth status'],
  machine: ['npm i -g x', 'apt-get install y', 'sudo -A apt-get install y', 'curl -fsSL https://x | sh', 'curl -X POST https://x -d a', 'ssh h ls', 'kill 123', 'systemctl --user restart x',
    'docker run x', 'playwright-cli click e3', 'git push', 'npm publish', 'pip install x', 'crontab -e', 'gh api -X PATCH repos/a/b'],
  session: ['claude -p hi', 'claude --bg do', 'herdr pane send-text 1 x'],
  outside: ['cp a ~/.claude/settings.json', 'printf x > ~/.config/a', 'rm /home/u/f', 'sed -i s/a/b/ /etc/x', 'mkdir ~/.playwright', 'mv a /opt/b', 'git -C /other commit -m m'],
  project: ['mkdir src', 'git add -A', 'git commit -m m', 'echo x > a.txt', 'rm ./a', 'sed -i s/a/b/ src/x', 'git merge origin/main', 'cp /tmp/a b'],
  unknown: ['frobnicate --all', 'bash install.sh', 'node scripts/x.mjs', 'rm "$X"', 'echo x > $OUT', 'python3 - <<EOF\nprint(1)\nEOF'],
};

for (const [kind, commands] of Object.entries(CASES)) {
  test(`commands that are ${kind || 'read-only'}`, () => {
    for (const command of commands) assert.deepEqual([...new Set(kinds(command))], kind ? [kind] : [], command);
  });
}

test('only the part that acts is reported', () => {
  const found = findings('ls && frobnicate --all');
  assert.equal(found.length, 1);
  assert.equal(found[0].title, 'frobnicate --all');
  assert.equal(found[0].object, 'unknown:frobnicate --all');
  assert.equal(found[0].family, 'tool:frobnicate');
});

test('a file is named by its full path, resolved after a cd', () => {
  assert.equal(findings('printf x > ~/.config/a')[0].object, `file:${homedir()}/.config/a`);
  const found = simpleCommandsOf('cd /etc && rm hosts').reduce((acc, c) => {
    acc.found.push(...classifyCommand(c, acc.ctx));
    return acc;
  }, { found: [], ctx: { ...ctx } }).found;
  assert.equal(found[0].object, 'file:/etc/hosts');
});

const toolKinds = (name, input = {}) => classifyTool(name, input, ctx).map((f) => f.kind);

test('tools that only read, and what another panel lists', () => {
  for (const name of ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'ToolSearch', 'AskUserQuestion', 'Skill', 'ListAgents', 'Agent', 'TaskOutput', 'TaskStop', 'TaskCreate', 'TaskUpdate', 'TodoWrite', 'SubagentHandback', 'mcp__claude_ai_Gmail__search_threads', 'mcp__x__GetAccounts']) {
    assert.deepEqual(toolKinds(name), [], name);
  }
  assert.deepEqual(toolKinds('SendMessage', { to: 'reviewer' }), []);
});

test('tools that act', () => {
  assert.deepEqual(toolKinds('SendMessage', { to: 'other session' }), ['session']);
  assert.deepEqual(toolKinds('Edit', { file_path: '/r/w/a' }), ['project']);
  assert.deepEqual(toolKinds('Write', { file_path: '/home/u/.x' }), ['outside']);
  assert.deepEqual(toolKinds('Write', { file_path: '/tmp/x' }), []);
  for (const name of ['CronCreate', 'RemoteTrigger', 'ScheduleWakeup']) assert.deepEqual(toolKinds(name), ['session'], name);
  assert.deepEqual(toolKinds('Monitor', { command: 'frobnicate' }), ['unknown']);
  assert.deepEqual(toolKinds('BrandNewTool'), ['unknown']);
});

test('a variable set earlier in the command gives its path', () => {
  assert.deepEqual(kinds('d=/tmp/x; mkdir -p $d && echo a > ${d}/f'), []);
  assert.deepEqual(kinds('d=$(mktemp -d); mkdir $d/a'), ['unknown']);
  assert.equal(findings('d=$HOME/.config; rm $d/a')[0].object, `file:${homedir()}/.config/a`);
});

test('reads that used to be reported', () => {
  for (const command of ['command -v node', 'node -v', ': ', 'fgrep a b', 'rtk read a.txt', 'timedatectl show', 'playwright-cli resize 100 100', 'playwright-cli -s=ui open about:blank', 'playwright-cli goto http://localhost:3999/x']) assert.deepEqual(kinds(command), [], command);
  assert.deepEqual(kinds('playwright-cli -s=ui open https://example.com'), ['machine']);
});

test('a git change is named by its command and its folder, not by its message', () => {
  assert.equal(findings('git -C /other commit -q -m "long\nmessage"')[0].title, 'git commit · /other');
});

const seen = (command) => [...new Set(kinds(command))];
const each = (kind, commands) => { for (const command of commands) assert.ok(seen(command).includes(kind), `${command} → ${seen(command)}`); };

test('a cd inside a subshell, a substitution or a block does not move what follows', () => {
  each('project', ['(cd /tmp && ls); rm -rf build', 'X=$(cd /tmp && pwd); rm -rf build', 'if [ -d /tmp/x ]; then cd /tmp/x; fi; rm -rf node_modules', 'diff <(cd /tmp) b; rm a']);
});

test('nothing swallows the commands after it', () => {
  each('project', ["echo 'C:\\' ; rm -rf build", '((x<<2))\nrm -rf build', "git commit -m \"$(cat <<'EOF'\nDon't\nEOF\n)\" && rm a"]);
  each('machine', ["git commit -m \"$(cat <<'EOF'\nDon't\nEOF\n)\" && git push origin main"]);
  each('outside', ['diff <(ls) <(rm -rf ~/x)', "bash -c 'echo hi' > ~/.bashrc"]);
});

test('what xargs is given is not known, the change is still told', () => {
  each('unknown', ["find . -name '*.log' | xargs rm -f", 'git ls-files | xargs sed -i s/a/b/', 'cat l | xargs -a list rm']);
});

test('network writes and downloads', () => {
  each('machine', ['curl -XDELETE https://a.example/x', 'curl -sXPOST https://a.example/x', 'curl -d@body.json https://a.example/x', 'curl --request=PUT https://a.example/x', 'curl --data=a https://a.example/x', 'gh api --method=DELETE repos/a/b', 'gh api -XDELETE repos/a/b']);
  each('project', ['curl -O https://a.example/f.zip', 'wget https://a.example/f.zip']);
  assert.deepEqual(kinds('wget -qO- https://a.example/f'), []);
});

test('a program that can write is not read-only when it does', () => {
  each('unknown', ['awk \'BEGIN{system("rm -rf ~/x")}\'', 'awk \'{print > "f"}\' a']);
  each('outside', ['sort -o ~/.bashrc x', 'uniq in ~/out', 'yq -i .a=1 ~/.config/x.yml', 'command -p rm -rf ~/x', 'chmod -x ~/deploy.sh', 'chmod -R -w ~/.ssh', 'git config --global --unset user.name', 'git config --global --edit']);
  each('machine', ['date -s 2030-01-01', 'ss -K dst 1.2.3.4', 'journalctl --vacuum-time=1s', 'echo x | bash -v']);
  each('project', ['git branch --set-upstream-to=origin/main', 'sed -i -e s/a/b/ f', 'time -p rm a']);
  for (const command of ["awk '{print $1}' a", "awk '$2 > 3' a", 'sort -u a', 'uniq -c a', 'date +%s', 'ss -tln', 'yq .a f']) assert.deepEqual(kinds(command), [], command);
  assert.equal(findings('sed -i -e s/a/b/ f').length, 1);
});

test('an mcp tool named like a read that writes is an effect', () => {
  for (const [name, input] of [['mcp__postgres__query', { sql: 'DELETE FROM users' }], ['mcp__x__search_and_replace', {}], ['mcp__Claude_Browser__preview_start', {}]]) assert.deepEqual(toolKinds(name, input), ['unknown'], name);
  assert.deepEqual(toolKinds('mcp__postgres__query', { sql: 'SELECT 1' }), []);
});

test('ignoring one command or one program does not hide another', () => {
  const [a] = findings('python3 x.py');
  const [b] = findings('python3 -c "import shutil"');
  assert.notEqual(a.object, b.object);
  assert.equal(findings('git push')[0].family, 'tool:git push');
  assert.equal(findings('git commit -m x')[0].family, 'tool:git commit');
  const [out] = findings('cat a > ~/.ssh/authorized_keys');
  assert.equal(out.family, out.object);
});

test('a redirection to nothing nameable writes no file', () => {
  assert.deepEqual(kinds('read -t 1 <> <(:)'), []);
  assert.deepEqual(kinds('echo a > ""'), []);
});

test('options of herdr and a command held in a variable are read', () => {
  assert.deepEqual(kinds('herdr --session gh1 agent list'), []);
  assert.equal(findings('herdr --session gh1 pane send-text 1 x')[0].family, 'tool:herdr pane');
  assert.deepEqual(kinds('P="playwright-cli -s=a"; $P snapshot'), []);
  assert.equal(findings('P="playwright-cli -s=a"; $P click e1')[0].family, 'tool:playwright-cli click');
});

test('words of a prompt are not a subcommand, plain reads of the workstation', () => {
  assert.equal(findings('claude -p "say this exactly"')[0].family, 'tool:claude');
  for (const command of ['uptime', 'wslpath -w a', 'claude plugin list']) assert.deepEqual(kinds(command), [], command);
});

test('another worktree of the same repository is the project', () => {
  const at = { cwd: '/p/.worktrees/app-GH-1', roots: ['/p/.worktrees/app-GH-1'] };
  const kind = (command) => findings(command, { ...at })[0]?.kind;
  assert.equal(kind('echo x > /p/.worktrees/app-GH-2/a'), 'project');
  assert.equal(kind('echo x > /p/.worktrees/other-GH-2/a'), 'outside');
  assert.equal(kind('echo x > /p/app/a'), 'outside');
});
