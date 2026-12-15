import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createForges, profile } from './core.mjs';

const run = promisify(execFile);

export function parseBranchStatus(text) {
  const out = { upstream: null, ahead: null, behind: null, dirty: 0 };
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('# branch.upstream ')) out.upstream = line.slice(18).trim();
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) { out.ahead = Number(m[1]); out.behind = Number(m[2]); }
    } else if (line && !line.startsWith('#')) out.dirty++;
  }
  return out;
}

export const forgeProjectOf = (remote) => createForges(profile()).parseRemote(remote);

export function gitlabProjectOf(remote) {
  const ref = forgeProjectOf(remote);
  return ref?.forge === 'gitlab' ? ref.project : null;
}

// A worktree's branch as it stands: uncommitted files, distance to its upstream and to origin/main.
// Read from the local clone only, never fetched: as fresh as the last fetch.
export function createBranchState({ exec = run, ttlMs = 30_000, now = Date.now } = {}) {
  const cache = new Map();
  const git = async (path, args) => (await exec('git', ['-C', path, ...args], { timeout: 10_000, maxBuffer: 4 << 20 })).stdout;
  return {
    async of(path) {
      const hit = cache.get(path);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      let value = null;
      try {
        const [status, counts, remote] = await Promise.all([
          git(path, ['status', '--porcelain=v2', '--branch']),
          git(path, ['rev-list', '--left-right', '--count', 'origin/main...HEAD']).catch(() => ''),
          git(path, ['remote', 'get-url', 'origin']).catch(() => ''),
        ]);
        const [mainBehind, mainAhead] = String(counts).trim().split(/\s+/).map(Number);
        value = { ...parseBranchStatus(status), mainBehind: Number.isFinite(mainBehind) ? mainBehind : null, mainAhead: Number.isFinite(mainAhead) ? mainAhead : null, ...(forgeProjectOf(remote) ?? { forge: null, project: null }) };
      } catch {
        value = null;
      }
      cache.set(path, { at: now(), value });
      return value;
    },
  };
}
