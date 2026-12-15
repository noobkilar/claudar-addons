import { homedir } from 'node:os';
import { GROUP_IDS, groupTitleOf } from '../web/groups.js';

export { GROUP_IDS, groupTitleOf };

const BY_KIND = {
  gmail_local: 'seen/messages', gmail_draft: 'seen/messages', gmail_sent: 'seen/messages', slack_local: 'seen/messages', slack_draft: 'seen/messages', slack_message: 'seen/messages',
  jira: 'seen/tickets', jira_draft: 'seen/tickets', ticket_draft: 'seen/tickets', artifact: 'seen/published', other: 'seen/published', worktree: 'project/worktrees',
};
const INSTALLERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'pipx', 'apt', 'apt-get', 'brew', 'dnf', 'snap', 'gem', 'uv', 'cargo']);
const PROCESSES = new Set(['kill', 'pkill', 'killall', 'systemctl', 'service', 'docker', 'kubectl']);
const NETWORK = new Set(['curl', 'wget', 'ssh', 'scp', 'claudar-api']);
const SCRIPTS = new Set(['node', 'python', 'python3', 'bash', 'sh', 'deno', 'ruby', 'php']);
const HISTORY = /^git (commit|merge|rebase|cherry-pick|revert|pull|reset|tag)$/;

// `tool:git push` → `git push`; for `sudo`, the program it runs.
function commandOf(e) {
  const family = String(e.family ?? '').replace(/^tool:/, '');
  if (family !== 'sudo') return family;
  return String(e.action ?? '').split(' ').slice(1).filter((w) => !w.startsWith('-')).join(' ') || family;
}

function fileGroupOf(path) {
  const inHome = String(path ?? '').startsWith(`${homedir()}/`) ? path.slice(homedir().length + 1) : null;
  if (inHome?.startsWith('.cache/')) return 'machine/cache';
  return inHome?.startsWith('.') ? 'machine/settings' : 'machine/files';
}

function machineGroupOf(e) {
  const command = commandOf(e);
  const program = command.split(' ')[0];
  if (command === 'git push') return 'seen/code';
  if (/^(npm|pnpm|yarn|bun|cargo|gem) publish$/.test(command)) return 'seen/published';
  if (program === 'gh' || program === 'glab') return /^\w+ issue\b/.test(command) ? 'seen/tickets' : 'seen/code';
  if (program === 'crontab') return 'sessions/scheduled';
  // A shell judged as acting on the machine is one fed by a pipe: an installer.
  if (program === '|' || INSTALLERS.has(program)) return 'machine/installs';
  if (PROCESSES.has(program)) return 'machine/processes';
  if (NETWORK.has(program)) return 'machine/network';
  return program === 'playwright-cli' ? 'machine/browser' : 'machine/other';
}

export function groupOf(e) {
  if (BY_KIND[e.kind]) return BY_KIND[e.kind];
  if (e.kind === 'mr') return /\b(gh|glab) issue\b/.test(e.command ?? '') ? 'seen/tickets' : 'seen/code';
  if (e.kind === 'machine') return machineGroupOf(e);
  if (e.kind === 'outside') return fileGroupOf(e.ref?.path);
  if (e.kind === 'project') return HISTORY.test(commandOf(e)) ? 'project/commits' : 'project/files';
  if (e.kind === 'session') {
    if (e.family === 'tool:SendMessage') return 'sessions/messages';
    return /^tool:(Cron|ScheduleWakeup|RemoteTrigger)/.test(e.family) ? 'sessions/scheduled' : 'sessions/started';
  }
  const program = commandOf(e).split(' ')[0];
  if (/^mcp__claudar__(start|close)_session$/.test(program)) return 'sessions/started';
  return SCRIPTS.has(program) ? 'scripts' : 'review';
}

const FORCE_PUSH = /\bgit\b.*\bpush\b.*(\s-f\b|\s--force|\s\+[\w/])/;
const FORGE_DELETE = /\b(gh|glab)\s+(?:[\w-]+\s+delete\b|api\b.*(-X|--method)[ =]?DELETE)/;
const RECURSIVE_RM = /\brm\b.*\s(-[a-zA-Z]*[rR]|--recursive)/;

// What cannot be taken back.
export function isDangerOf(e) {
  const action = String(e.action ?? e.command ?? '');
  return FORCE_PUSH.test(action) || FORGE_DELETE.test(action) || (e.kind === 'outside' && RECURSIVE_RM.test(action));
}
