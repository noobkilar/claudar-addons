import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

// A command line cut into words the way a shell would, quotes included, with nothing else of a shell.
export function wordsOf(command, home = homedir()) {
  const words = [];
  for (const [raw] of String(command ?? '').matchAll(/(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\])+/g)) {
    const word = raw.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/g, (_, double, single, escaped) => double?.replace(/\\(["\\])/g, '$1') ?? single ?? escaped);
    words.push(/^~(\/|$)/.test(raw) ? home + word.slice(1) : word);
  }
  return words;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value) => (typeof value === 'string' && value ? value : null);
const textsOf = (value) => (Array.isArray(value) ? value.filter(textOf) : []);
const isCommand = (value) => Array.isArray(value) && value.length > 0 && value.every((word) => typeof word === 'string') && value[0] !== '';

function layerOf(key, raw) {
  const build = (value) => (['string', 'number'].includes(typeof value?.build) ? String(value.build) : null);
  const installed = build(raw.installed);
  const latest = build(raw.latest);
  return {
    label: textOf(raw.label) ?? key,
    installed: installed === null ? null : { build: installed, at: textOf(raw.installed.at) },
    latest: latest === null ? null : { build: latest },
    behind: Number.isInteger(raw.behind) && raw.behind >= 0 ? raw.behind : null,
  };
}

function answerOf(raw) {
  if (!isObject(raw) || raw.version !== 1 || !isObject(raw.layers) || !isObject(raw.sessions)) return null;
  const layers = Object.fromEntries(Object.entries(raw.layers).filter(([, layer]) => isObject(layer)).map(([key, layer]) => [key, layerOf(key, layer)]));
  const known = (keys) => textsOf(keys).filter((key) => Object.hasOwn(layers, key));
  const sessions = Object.fromEntries(Object.entries(raw.sessions).filter(([, session]) => isObject(session)).map(([id, session]) => {
    const { update } = session;
    const isUpdate = isObject(update) && textOf(update.cwd) && isCommand(update.command);
    return [id, {
      layers: known(session.layers),
      staleLayers: known(session.staleLayers),
      update: isUpdate ? { cwd: update.cwd, command: update.command, script: textOf(update.script) } : null,
    }];
  }));
  return { layers, sessions, covers: textsOf(raw.covers), notices: textsOf(raw.notices) };
}

const lastLineOf = (text) => text.trim().split('\n').at(-1)?.slice(0, 300) ?? '';

// Asks the team's command about the sessions. Its answer is read strictly: an error says why it is refused.
export function askSource({ command, sessions, isRefresh = false, timeoutMs = 60_000 }) {
  const [file, ...args] = wordsOf(command);
  if (!file) return Promise.resolve({ error: 'La commande est vide.' });
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let failure = null;
    // Its own process group: what the command started stops with it.
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    const stop = (why) => {
      failure ??= why;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    };
    const timer = setTimeout(() => stop(`La commande n’a pas répondu en ${Math.round(timeoutMs / 1000)} s.`), timeoutMs);
    const end = (result) => { clearTimeout(timer); done(result); };
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; if (stdout.length > MAX_OUTPUT_BYTES) stop('La réponse est trop longue.'); });
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr = (stderr + text).slice(-4000); });
    child.on('error', (err) => end({ error: `La commande n’a pas démarré : ${err.message}` }));
    child.on('close', (code) => {
      if (failure) return end({ error: failure });
      if (code !== 0) return end({ error: `La commande a échoué (code ${code}) : ${lastLineOf(stderr) || 'aucun message'}` });
      let raw;
      try { raw = JSON.parse(stdout); } catch { return end({ error: 'La réponse n’est pas du JSON seul.' }); }
      const answer = answerOf(raw);
      return end(answer ? { answer } : { error: 'La réponse n’a pas la forme attendue (version 1, layers, sessions).' });
    });
    // A command that does not read its input closes it early.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ version: 1, isRefresh, sessions }));
  });
}
