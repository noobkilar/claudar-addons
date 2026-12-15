import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { shareable } from './rules.mjs';

// The maintainer's rules, proposed to everyone: added to rules.json on a branch of their own, in a
// throwaway clone of the catalog (the installed addon is not inside a checkout), then opened as a pull request.

const exec = promisify(execFile);
const CATALOG = 'noobkilar/claudar-addons';
const RULES = join('effects', 'rules.json');
const runCommand = async (command, args, options) => (await exec(command, args, { ...options, timeout: 120_000 })).stdout;

// JSON with each list of words on its line, so that a publication's diff shows the rules alone.
const lined = (value) => JSON.stringify(value, null, 2).replace(/\[\s*((?:"(?:[^"\\]|\\.)*",?\s*)+)\]/g, (all, items) => `[${items.trim().replace(/",\s+"/g, '", "')}]`);

function addTo(file, rules) {
  const shared = JSON.parse(readFileSync(file, 'utf8'));
  const known = new Map((shared.rules ?? []).map((r) => [r.match, r]));
  const added = shareable(rules).filter((r) => known.get(r.match)?.do !== r.do || (known.get(r.match)?.group ?? null) !== r.group);
  for (const rule of added) known.set(rule.match, rule);
  if (added.length) writeFileSync(file, `${lined({ ...shared, rules: [...known.values()] })}\n`);
  return added.length;
}

// The pull request's URL, or null when there is nothing new to publish.
export async function publishRules({ rules, run = runCommand, now = Date.now, scratch = () => mkdtempSync(join(tmpdir(), 'claudar-effects-')) }) {
  const branch = `ops/effects-rules-${now()}`;
  const dir = scratch();
  const tree = join(dir, 'catalog');
  const git = (args) => run('git', args, { cwd: tree });
  let isPushed = false;
  let url = null;
  try {
    await run('gh', ['repo', 'clone', CATALOG, tree, '--', '--depth', '1'], { cwd: dir });
    await git(['switch', '--no-track', '-c', branch]);
    const count = addTo(join(tree, RULES), rules);
    if (!count) return null;
    const title = `[OPS] Effects: ${count} shared rule${count > 1 ? 's' : ''}`;
    await git(['add', RULES]);
    await git(['commit', '-m', title]);
    await git(['push', '-u', 'origin', branch]);
    isPushed = true;
    url = (await run('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', 'Rules published from the Effects panel.'], { cwd: tree })).trim();
    return url;
  } finally {
    // Tidying must not hide what happened.
    if (isPushed && !url) await git(['push', 'origin', '--delete', branch]).catch((e) => process.emitWarning(`effects publish: ${e.message}`));
    rmSync(dir, { recursive: true, force: true });
  }
}
