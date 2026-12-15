import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import { simpleCommandsOf } from './shell.mjs';

// Whether a simple command or a tool call changes something, and what. Read-only is the list
// (rules.json); what no rule recognises is reported as unknown.

const { readOnly } = JSON.parse(readFileSync(new URL('../rules.json', import.meta.url), 'utf8'));
const PROGRAMS = new Set(readOnly.programs);
const TOOLS = new Set(readOnly.tools);

const TEMPORARY = /^\/(tmp|var\/tmp|dev|proc)(\/|$)/;
const LOCAL_URL = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/;
const MCP_READS = /(^|_)(get|list|search|read|query|describe)/i;
const MCP_WRITES = /(^|_)(create|update|edit|delete|send|add|post|publish|upload|share|schedule|respond|reply|trash|label|move|merge|mark|set|write|replace|start|stop|run|execute|apply|insert|remove|close|click|type|fill|navigate|drop)/i;
const SQL_WRITES = /\b(insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+\w|alter\s+\w|truncate\s)/i;
const INSTALL_VERBS = new Set(['install', 'i', 'add', 'ci', 'remove', 'rm', 'uninstall', 'un', 'upgrade', 'update', 'purge', 'autoremove', 'publish', 'link']);

const finding = (kind, verb, title, object, family) => ({ kind, verb, title, object, family });
// « Tout « git push » » must not hide every git: these programs are told with their subcommand.
const WITH_SUBCOMMANDS = new Set(['git', 'gh', 'glab', 'npm', 'pnpm', 'yarn', 'bun', 'systemctl', 'docker', 'kubectl', 'apt', 'apt-get', 'herdr', 'claude', 'playwright-cli', 'claudar-api']);
const CLAUDE_SUBCOMMANDS = new Set(['mcp', 'plugin', 'update', 'config']);
const familyOf = (program, text) => {
  const words = WITH_SUBCOMMANDS.has(program) ? withoutGlobals(program, text.split(' ').slice(1)) : [];
  // A `claude -p` prompt is words too.
  const sub = words.find((w) => (program === 'claude' ? CLAUDE_SUBCOMMANDS.has(w) : /^[a-z][\w-]*$/.test(w)));
  return `tool:${[program, sub].filter(Boolean).join(' ')}`;
};
const act = (kind, verb, program, text) => [finding(kind, verb, text, `${kind}:${text}`, familyOf(program, text))];
const unknown = (program, sub, text) => [finding('unknown', program, text, `unknown:${text}`, familyOf(program, text))];

const absoluteOf = (path, cwd) => resolve(cwd, path.replace(/^~(?=\/|$)/, homedir()));
const isInside = (path, root) => path === root || path.startsWith(`${root}/`);
// The other worktrees of a project started in one: `<projects>/.worktrees/<repo>-*`.
const isSibling = (path, root) => {
  const repo = /^(.*\/\.worktrees\/[^/]+?)-(?:[A-Za-z]+-)?\d[^/]*$/.exec(root)?.[1];
  return Boolean(repo) && path.startsWith(`${repo}-`);
};

// One written, moved or deleted path: nothing when temporary, else inside or outside the project.
function fileFinding(path, { cwd, roots }, verb, program) {
  if (/[$`]/.test(path)) return unknown(program, verb, `${verb} ${path}`);
  const full = absoluteOf(path, cwd);
  if (TEMPORARY.test(full)) return [];
  const kind = roots.some((root) => isInside(full, root) || isSibling(full, root)) ? 'project' : 'outside';
  // Outside the project, a program is never ignored wholesale: one file at a time.
  const family = kind === 'outside' ? `file:${full}` : `tool:${verb.startsWith('git ') ? verb : program}`;
  return [{ ...finding(kind, verb, full.replace(homedir(), '~'), `file:${full}`, family), path: full }];
}

const operandsOf = (args) => args.filter((a) => !a.startsWith('-'));
// The mode of chmod may itself start with a dash: `chmod -x file`.
const afterMode = (args) => args.filter((a) => !/^(-[Rvcf]+|--.*)$/.test(a)).slice(1);

const FILE_PROGRAMS = {
  rm: (args) => ['supprimé', operandsOf(args)],
  rmdir: (args) => ['supprimé', operandsOf(args)],
  mkdir: (args) => ['créé', operandsOf(args)],
  touch: (args) => ['écrit', operandsOf(args)],
  truncate: (args) => ['écrit', operandsOf(args).slice(-1)],
  cp: (args) => ['écrit', operandsOf(args).slice(-1)],
  ln: (args) => ['lié', operandsOf(args).slice(-1)],
  mv: (args) => ['déplacé', operandsOf(args).slice(-1)],
  install: (args) => ['écrit', operandsOf(args).slice(-1)],
  chmod: (args) => ['droits', afterMode(args)],
  chown: (args) => ['droits', afterMode(args)],
};

// `herdr --session X agent list`: the program's own options are not its subcommand.
const GLOBAL_VALUE_OPTIONS = { herdr: ['--session'], 'playwright-cli': ['-s', '--session'] };
const withoutGlobals = (program, args) => args.filter((a, i) => !(GLOBAL_VALUE_OPTIONS[program] ?? []).some((o) => a === o || a.startsWith(`${o}=`) || args[i - 1] === o));

const isListed = (program, args) => {
  const list = readOnly.subcommands[program];
  if (!list) return false;
  // A subcommand may follow options of the program itself: `systemctl --user is-active`.
  const fromSubcommand = args.slice(Math.max(0, args.findIndex((a) => !a.startsWith('-'))));
  return list.includes('*') || [args, fromSubcommand].some((words) => list.includes(words[0]) || list.includes(words.slice(0, 2).join(' ')));
};

function gitFindings(args, ctx, text) {
  let { cwd } = ctx;
  let rest = args;
  while (rest[0]?.startsWith('-')) {
    if (rest[0] === '-C' && rest[1]) cwd = absoluteOf(rest[1], cwd);
    rest = rest.slice(rest[0] === '-C' || rest[0] === '-c' ? 2 : 1);
  }
  const [sub, ...options] = rest;
  if (!sub || isListed('git', rest)) return [];
  if (sub === 'branch' && !options.some((o) => /^-[dDmMcCu]|^--(delete|move|copy|set-upstream-to|unset-upstream|edit-description)/.test(o)) && !operandsOf(options).length) return [];
  if (sub === 'tag' && (!options.length || options[0] === '-l')) return [];
  const isConfigWrite = options.some((o) => /^(-e|--(edit|unset|unset-all|add|replace-all|remove-section|rename-section))$/.test(o)) || operandsOf(options).length > 1;
  if (sub === 'config' && !isConfigWrite) return [];
  if (sub === 'remote' && !options.length) return [];
  if (sub === 'push') return options.includes('--dry-run') ? [] : act('machine', 'git push', 'git', text);
  if (sub === 'config' && options.includes('--global')) return fileFinding('~/.gitconfig', ctx, 'git config', 'git').map((f) => ({ ...f, title: `git config · ${f.title}` }));
  return fileFinding(cwd, { ...ctx, cwd }, `git ${sub}`, 'git').map((f) => ({ ...f, title: `git ${sub} · ${f.title}` }));
}

// `--method=DELETE`, `--request PUT`, `-XPOST`, `-sXPOST`.
function methodOf(args) {
  for (const [i, a] of args.entries()) {
    const found = /^--(?:request|method)=(\w+)$/.exec(a) ?? /^-[a-zA-Z]*X(\w+)$/.exec(a);
    if (found) return found[1].toUpperCase();
    if (/^(--request|--method|-[a-zA-Z]*X)$/.test(a)) return args[i + 1]?.toUpperCase();
  }
  return null;
}

function isWritingRequest(program, args) {
  if (program === 'wget') return args.some((a) => /^--(post|method|body)/.test(a));
  const method = methodOf(args);
  if (method && method !== 'GET' && method !== 'HEAD') return true;
  return args.some((a) => /^--(data[\w-]*|form[\w-]*|upload-file|json)(=|$)/.test(a) || /^-[sSfLkvi]*[dFT]/.test(a));
}

// The files a request saves: the one named, else the one the URL names.
function savedBy(program, args) {
  const flag = program === 'wget' ? /^(-[a-zA-Z]*O|--output-document)$/ : /^(-[a-zA-Z]*o|--output)$/;
  const named = args.flatMap((a, i) => (flag.test(args[i - 1] ?? '') ? [a] : []));
  const urls = args.filter((a) => /^https?:\/\//.test(a));
  const isFromUrl = program === 'wget' ? !named.length && !args.some((a) => /O-$|^--spider$|^--output-document=-$/.test(a)) : args.some((a) => /^(-[a-zA-Z]*O|--remote-name)$/.test(a));
  return [...named.filter((p) => p !== '-'), ...(isFromUrl ? urls.map((u) => u.split(/[?#]/)[0].split('/').pop() || 'index.html') : [])];
}

function requestFindings(program, args, ctx, text) {
  const files = savedBy(program, args).flatMap((p) => fileFinding(p, ctx, 'écrit', program));
  const isLocal = args.some((a) => LOCAL_URL.test(a));
  if (isWritingRequest(program, args)) return [...act('machine', isLocal ? 'requête locale' : 'requête', program, text), ...files];
  return files;
}

function packageFindings(program, args, ctx, text) {
  const [sub, second] = operandsOf(args);
  if (!sub || isListed(program, args)) return [];
  const verb = program === 'uv' || program === 'cargo' ? (sub === 'install' || second === 'install' ? 'install' : null) : sub;
  if (!INSTALL_VERBS.has(verb)) return unknown(program, sub, text);
  const isLocalToProject = ['npm', 'pnpm', 'yarn', 'bun'].includes(program) && verb !== 'publish' && !args.some((a) => a === '-g' || a === '--global' || a === '--prefix');
  if (!isLocalToProject) return act('machine', `${program} ${sub}`, program, text);
  return fileFinding(ctx.cwd, ctx, `${program} ${sub}`, program).map((f) => ({ ...f, title: text }));
}

function apiFindings(program, args, text) {
  const method = methodOf(args);
  const isWrite = method ? method !== 'GET' : args.some((a) => /^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a));
  return isWrite ? act('machine', `${program} api`, program, text) : [];
}

const PACKAGE_PROGRAMS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'pipx', 'apt', 'apt-get', 'brew', 'dnf', 'snap', 'gem', 'uv', 'cargo']);
// Programs whose every subcommand outside the read-only list acts on the machine.
const ACTING_PROGRAMS = new Set(['ssh', 'scp', 'kill', 'pkill', 'killall', 'systemctl', 'service', 'docker', 'kubectl', 'crontab', 'apt-cache']);

// Programs that read, except with these arguments.
const READS_UNLESS = {
  awk: (args, ctx, text) => (args.some((a) => /system\s*\(|\|\s*getline|\bprintf?\b[^;}]*(>|\|)/.test(a)) ? unknown('awk', null, text) : []),
  sort: (args, ctx) => args.flatMap((a, i) => (/^(-o|--output)$/.test(args[i - 1] ?? '') ? fileFinding(a, ctx, 'écrit', 'sort') : [])),
  uniq: (args, ctx) => operandsOf(args).filter((a) => !/^\d+$/.test(a)).slice(1).flatMap((p) => fileFinding(p, ctx, 'écrit', 'uniq')),
  yq: (args, ctx) => (args.some((a) => /^(-i|--inplace)$/.test(a)) ? operandsOf(args).slice(1).flatMap((p) => fileFinding(p, ctx, 'modifié', 'yq')) : []),
  date: (args, ctx, text) => (args.some((a) => /^(-s|--set)/.test(a)) ? act('machine', 'date', 'date', text) : []),
  ss: (args, ctx, text) => (args.some((a) => /^(-[a-zA-Z]*K|--kill)$/.test(a)) ? act('machine', 'ss', 'ss', text) : []),
  journalctl: (args, ctx, text) => (args.some((a) => /^--(vacuum|rotate|flush)/.test(a)) ? act('machine', 'journalctl', 'journalctl', text) : []),
};

// Looking at a page, or opening one served by this machine, changes nothing outside it.
function browserFindings(args, text) {
  const [sub, ...rest] = operandsOf(args);
  const isLocalVisit = (sub === 'open' || sub === 'goto') && rest.every((url) => LOCAL_URL.test(url) || /^(about|data|file):/.test(url));
  return !sub || isLocalVisit || isListed('playwright-cli', [sub]) ? [] : act('machine', `playwright-cli ${sub}`, 'playwright-cli', text);
}

function programFindings(program, args, ctx, text) {
  if (program === 'sudo') return args.some((a) => /^(-V|--version|-l|-v)$/.test(a)) ? [] : act('machine', 'sudo', program, text);
  const isShell = program === 'bash' || program === 'sh';
  if (args.length === 1 && (/^(--version|--help)$/.test(args[0]) || (/^-[vV]$/.test(args[0]) && !isShell))) return [];
  if (READS_UNLESS[program]) return READS_UNLESS[program](args, ctx, text);
  if (program === 'find') {
    if (args.includes('-delete')) return fileFinding(args[0] ?? '.', ctx, 'supprimé', program);
    return args.some((a) => /^-(exec|execdir|ok)$/.test(a)) ? unknown(program, '-exec', text) : [];
  }
  if (program === 'sed') {
    if (!args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a))) return [];
    const hasScriptFlag = args.some((a) => a === '-e' || a === '-f');
    const files = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '-e' && args[i - 1] !== '-f');
    return (hasScriptFlag ? files : files.slice(1)).flatMap((p) => fileFinding(p, ctx, 'modifié', program));
  }
  if (FILE_PROGRAMS[program]) {
    const [verb, paths] = FILE_PROGRAMS[program](args);
    return paths.flatMap((p) => fileFinding(p, ctx, verb, program));
  }
  if (PROGRAMS.has(program)) return [];
  if (program === 'playwright-cli') return browserFindings(args, text);
  if (program === 'git') return gitFindings(args, ctx, text);
  if (program === 'curl' || program === 'wget') return requestFindings(program, args, ctx, text);
  if (program === 'gh' || program === 'glab') {
    if (args[0] === 'api') return apiFindings(program, args, text);
    return isListed(program, args) ? [] : act('machine', `${program} ${args.slice(0, 2).join(' ')}`, program, text);
  }
  if (PACKAGE_PROGRAMS.has(program)) return packageFindings(program, args, ctx, text);
  if (isListed(program, args)) return [];
  if (program === 'claude') return args.some((a) => /^(-p|--print|--bg)$/.test(a)) ? act('session', 'session lancée', program, text) : unknown(program, args[0], text);
  if (program === 'herdr') return act('session', `herdr ${args.slice(0, 2).join(' ')}`, program, text);
  if (program === 'claudar-api') return args[0] === 'send' ? act('machine', 'requête', program, text) : unknown(program, args[0], text);
  if (ACTING_PROGRAMS.has(program)) return act('machine', program, program, text);
  if (program === 'bash' || program === 'sh') {
    if (args.includes('-n')) return [];
    // A shell given no script reads it from the pipe.
    // Its own family: ruling the scripts one runs must not rule what is piped into a shell.
    return operandsOf(args).length ? unknown(program, operandsOf(args)[0], text) : act('machine', 'script reçu', program, text).map((f) => ({ ...f, family: `tool:| ${program}` }));
  }
  return unknown(program, /^[a-z][\w-]*$/.test(args[0] ?? '') ? args[0] : null, text);
}

// A `cd` moves `ctx.cwd` for the commands judged after it.
export function classifyCommand(simple, ctx) {
  ctx.folders ??= [];
  if (simple.move === 'enter') ctx.folders.push(ctx.cwd);
  if (simple.move === 'leave') ctx.cwd = ctx.folders.pop() ?? ctx.cwd;
  if (simple.move) return [];
  ctx.vars ??= { HOME: homedir() };
  const expand = (word) => word.replace(/\$\{(\w+)\}|\$(\w+)/g, (whole, braced, bare) => ctx.vars[braced ?? bare] ?? whole);
  // `$P click` with P="playwright-cli -s=a" runs the program the variable starts with.
  const words = simple.words.map(expand);
  if (/^\$/.test(simple.words[0] ?? '') && words[0].includes(' ')) words.splice(0, 1, ...words[0].split(' ').filter(Boolean));
  const [first, ...rest] = words;
  const args = first ? withoutGlobals(basename(first), rest) : rest;
  // A value a substitution gives is not known: its name stays unresolved.
  if (!first) for (const [name, value] of Object.entries(simple.assigns)) ctx.vars[name] = value ? expand(value) : `$${name}`;
  const program = first ? basename(first) : null;
  const redirected = simple.writes.map(expand).flatMap((p) => fileFinding(p, ctx, 'écrit', program ?? 'shell'));
  if (!program) return redirected;
  if (program === 'cd') {
    if (args[0] && !/[$`]/.test(args[0])) ctx.cwd = absoluteOf(args[0], ctx.cwd);
    return redirected;
  }
  return [...programFindings(program, args, ctx, simple.text), ...redirected];
}

export function classifyTool(name, input = {}, ctx) {
  if (TOOLS.has(name)) return [];
  if (name === 'Write' || name === 'Edit' || name === 'NotebookEdit') {
    return fileFinding(String(input.file_path ?? input.notebook_path ?? ''), ctx, name === 'Write' ? 'écrit' : 'modifié', name);
  }
  if (name === 'SendMessage') {
    const to = String(input.to ?? '');
    return ctx.isSubagent(to) ? [] : [finding('session', 'message', `Message à ${to}`, `session:${to}`, 'tool:SendMessage')];
  }
  if (name === 'CronCreate' || name === 'CronDelete' || name === 'RemoteTrigger' || name === 'ScheduleWakeup') {
    return [finding('session', 'planifié', name, `session:${name}`, `tool:${name}`)];
  }
  if (name === 'Monitor' && input.command) {
    const inMonitor = { ...ctx };
    return simpleCommandsOf(input.command).flatMap((c) => classifyCommand(c, inMonitor));
  }
  const mcp = /^mcp__(?:claude_ai_)?(.+?)__(.+)$/.exec(name);
  const isWritingSql = () => Object.values(input).some((v) => typeof v === 'string' && SQL_WRITES.test(v));
  if (mcp && MCP_READS.test(mcp[2]) && !MCP_WRITES.test(mcp[2]) && !isWritingSql()) return [];
  return [finding('unknown', name, name, `unknown:${name}`, `tool:${name}`)];
}
