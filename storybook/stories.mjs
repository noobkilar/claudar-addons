// Which stories a session concerns: what its transcript wrote or named, against Storybook's index.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const WRITERS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const EXTENSIONS = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '.svelte', '/index.js', '/index.jsx', '/index.ts', '/index.tsx'];
const IMPORT = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"?]+)/g;
const NAMED = /(?:\/story\/|(?<![\w-])story:)([a-z0-9-]*[a-z0-9]--[a-z0-9-]*[a-z0-9])/g;
const DEPTH = 3;

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
const blocksOf = (line) => (Array.isArray(line.message?.content) ? line.message.content : []);

// What the developer or Claude wrote: injected context and tool results quote ids without meaning them.
function wordsOf(line) {
  if (line.isMeta) return [];
  const { content } = line.message ?? {};
  if (line.type === 'user' && typeof content === 'string') return content.startsWith('<') ? [] : [content];
  if (line.type !== 'assistant') return [];
  return blocksOf(line).map((b) => (b.type === 'text' ? b.text : b.type === 'tool_use' && b.name === 'Bash' ? b.input?.command : null)).filter(Boolean);
}

export function mentionsOf(lines) {
  const failed = new Set(lines.flatMap(blocksOf).filter((b) => b.type === 'tool_result' && b.is_error).map((b) => b.tool_use_id));
  const edited = [], opened = [];
  lines.forEach((line, at) => {
    for (const block of blocksOf(line)) {
      if (block.type !== 'tool_use' || !WRITERS.includes(block.name) || failed.has(block.id)) continue;
      const path = block.input?.file_path ?? block.input?.notebook_path;
      if (typeof path === 'string' && isAbsolute(path)) edited.push({ path, at });
    }
    for (const text of wordsOf(line)) for (const m of text.matchAll(NAMED)) opened.push({ id: m[1], at });
  });
  return { edited, opened };
}

function repoOf(folder) {
  for (let dir = folder; dirname(dir) !== dir; dir = dirname(dir)) if (existsSync(join(dir, '.git'))) return dir;
  return null;
}

function storybooksUnder(folder, depth = 0) {
  let entries;
  try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  const folders = entries.filter((e) => e.isDirectory() && e.name !== 'node_modules');
  const own = folders.some((e) => e.name === '.storybook') ? [folder] : [];
  if (depth === DEPTH) return own;
  return [...own, ...folders.filter((e) => !e.name.startsWith('.')).flatMap((e) => storybooksUnder(join(folder, e.name), depth + 1))];
}

function importsOf(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  return [...text.matchAll(IMPORT)]
    .map((m) => resolve(dirname(file), m[1]))
    .map((path) => EXTENSIONS.map((ext) => `${path}${ext}`).find(isFile))
    .filter(Boolean);
}

export function storiesOf({ entries, lines, cwd }) {
  const { edited, opened } = mentionsOf(lines);
  const repos = new Set([cwd, ...edited.map((e) => dirname(e.path))].filter(Boolean).map(repoOf).filter(Boolean));
  const roots = [...repos].flatMap((repo) => storybooksUnder(repo));
  const editedAt = new Map(edited.map((e) => [e.path, e.at]));
  const openedAt = new Map(opened.map((o) => [o.id, o.at]));

  const sources = new Map();
  const sourcesOf = (importPath) => {
    if (!sources.has(importPath)) {
      const files = roots.map((root) => resolve(root, importPath)).filter(isFile);
      sources.set(importPath, { files, watched: files.flatMap((file) => [file, ...importsOf(file)]) });
    }
    return sources.get(importPath);
  };
  const shown = (file) => {
    const inCwd = cwd ? relative(cwd, file) : '..';
    return inCwd.startsWith('..') ? file : inCwd;
  };

  return entries
    .filter((entry) => entry.type !== 'docs')
    .map((entry) => {
      const { files, watched } = sourcesOf(entry.importPath);
      const wrote = Math.max(-1, ...watched.map((file) => editedAt.get(file) ?? -1));
      const named = openedAt.get(entry.id) ?? -1;
      const at = Math.max(wrote, named);
      const file = files.find((f) => editedAt.has(f)) ?? files[0];
      return { at, story: { id: entry.id, title: entry.title, name: entry.name, file: file ? shown(file) : entry.importPath, why: wrote >= named ? 'edited' : 'opened' } };
    })
    .filter(({ at }) => at >= 0)
    .sort((a, b) => b.at - a.at)
    .map(({ story }) => story);
}
