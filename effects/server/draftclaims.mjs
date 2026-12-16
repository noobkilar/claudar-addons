import { homedir } from 'node:os';
import { expandHome } from './effects.mjs';
import { simpleCommandsOf } from './shell.mjs';

// Which session's own tool call wrote a draft file: the evidence a guess gives way to.

export const DRAFT_PATH = /\/claudar\/drafts\/(slack|gmail|jira|github|clickup)\/[^/\s'"]+\.md$/;

const absolute = (cwd, path) => (path.startsWith('/') || !cwd ? path : `${cwd.replace(/\/+$/, '')}/${path}`);

// Redirections, `tee`, `cp` and `mv`, each read against the `cd`s and variables before it.
function bashWrites(command, startCwd) {
  const vars = { HOME: homedir() };
  const folders = [];
  let cwd = startCwd;
  const expand = (word) => word.replace(/\$\{(\w+)\}|\$(\w+)/g, (whole, braced, bare) => vars[braced ?? bare] ?? whole);
  const pathOf = (word) => absolute(cwd, expandHome(expand(word)));
  const out = [];
  for (const { words, writes, assigns, move } of simpleCommandsOf(command)) {
    if (move === 'enter') folders.push(cwd);
    else if (move === 'leave') cwd = folders.pop() ?? cwd;
    if (move) continue;
    out.push(...writes.map(pathOf));
    if (!words.length) for (const [name, value] of Object.entries(assigns)) vars[name] = expandHome(expand(value));
    const [program, ...args] = words.map(expand);
    const operands = args.filter((a) => !a.startsWith('-'));
    if (program === 'cd' && operands[0]) cwd = pathOf(operands[0]);
    if ((program === 'cp' || program === 'mv') && operands.length > 1) out.push(pathOf(operands.at(-1)));
  }
  return out;
}

export function draftsWrittenBy({ name, input = {} }, cwd = null) {
  const written = name === 'Write' ? [String(input.file_path ?? '')] : name === 'Bash' ? bashWrites(String(input.command ?? ''), cwd) : [];
  return [...new Set(written.filter((path) => DRAFT_PATH.test(path)))];
}

// Every draft write of the live sessions and their subagents, each transcript read incrementally.
export function createDraftClaims({ sessions, createLineCache, subagentsOf }) {
  const linesOf = createLineCache((line) => {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) return undefined;
    const paths = line.message.content.filter((c) => c?.type === 'tool_use' && /drafts/.test(`${line.cwd} ${JSON.stringify(c.input)}`)).flatMap((c) => draftsWrittenBy(c, line.cwd ?? null));
    return paths.length ? { at: line.timestamp ?? null, paths } : undefined;
  }, { maxFiles: 200 });
  return () => sessions().flatMap(({ sessionId, path }) => [path, ...subagentsOf(path).map((a) => a.path)]
    .flatMap((p) => linesOf(p))
    .flatMap(({ at, paths }) => paths.map((written) => ({ sessionId, path: written, at }))));
}
