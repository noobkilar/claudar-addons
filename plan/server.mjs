import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { ledgerPathsOf, mergeLedger, parseLedger, parsePlan, planLinesReader, plansTouched, taskListOf } from './plan.mjs';

const execFileP = promisify(execFile);
const TRACKER_TTL_MS = 60_000;

// The plans and specs a session touched, the chosen one parsed with its SDD ledger and
// spec-tracker's tickets, and Claude's own task list.
export function activate(claudar) {
  const planLinesOf = planLinesReader(claudar.core.createLineCache);
  // spec-tracker reads Jira and GitLab: one call per plan a minute at most.
  const trackerCache = new Map();
  async function planTracker(path) {
    const hit = trackerCache.get(path);
    if (hit && Date.now() - hit.at < TRACKER_TTL_MS) return hit.value;
    const value = await execFileP('spec-tracker', ['json', path], { timeout: 20_000 }).then(({ stdout }) => JSON.parse(stdout)).catch(() => null);
    trackerCache.set(path, { at: Date.now(), value });
    return value;
  }

  return {
    routes: {
      'GET /plan': async ({ url }) => {
        const session = claudar.session(String(url.searchParams.get('sessionId') ?? ''));
        if (!session?.path || !existsSync(session.path)) return { json: { plans: [], plan: null, taskList: [] } };
        const lines = planLinesOf(session.path);
        const plans = plansTouched(lines).filter((p) => existsSync(p.path));
        const asked = String(url.searchParams.get('path') ?? '');
        const chosen = plans.find((p) => p.path === asked) ?? plans[0] ?? null;
        let plan = null;
        if (chosen) {
          const root = (await execFileP('git', ['-C', dirname(chosen.path), 'rev-parse', '--show-toplevel']).catch(() => ({ stdout: '' }))).stdout.trim();
          let ledger = null;
          for (const ledgerPath of root ? ledgerPathsOf(chosen.path, root) : []) {
            ledger = existsSync(ledgerPath) ? parseLedger(readFileSync(ledgerPath, 'utf8'), chosen.path) : null;
            if (ledger) break;
          }
          plan = { ...chosen, repo: root ? basename(root) : null, ...mergeLedger(parsePlan(readFileSync(chosen.path, 'utf8')), ledger), tracker: await planTracker(chosen.path) };
        }
        return { json: { plans, plan, taskList: taskListOf(lines) } };
      },
    },
  };
}
