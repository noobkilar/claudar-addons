import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { openFlowsIndex } from './index.mjs';

const RESCAN_MS = 5 * 60_000;
const FIRST_SCAN_MS = 3_000;
const numberOr = (value, fallback) => (value != null && Number.isFinite(Number(value)) ? Number(value) : fallback);

// The skills' runs, indexed from the transcripts by a worker and read back for the page.
export function activate(claudar) {
  const { dataDir, claudarDir } = claudar;
  const dbPath = join(dataDir, 'flows.sqlite');
  const index = openFlowsIndex(dbPath, claudar.core);
  let scan = { running: false, last: null };
  let worker = null;
  let timers = [];

  function scanNow() {
    if (scan.running) return;
    scan = { ...scan, running: true };
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { dbPath, claudarDir } });
    const done = (last) => { scan = { running: false, last: { at: Date.now(), ...last } }; claudar.broadcast('flows', scan); worker?.terminate(); worker = null; };
    worker.once('message', (m) => done(m.ok ? m.result : { error: m.error }));
    worker.once('error', (err) => done({ error: String(err?.message ?? err) }));
    worker.postMessage(claudar.core.projectsRoot());
  }

  timers = [setTimeout(scanNow, FIRST_SCAN_MS), setInterval(scanNow, RESCAN_MS)];
  return {
    routes: {
      'GET /summary': async ({ url }) => ({ json: { summary: index.summary({ from: numberOr(url.searchParams.get('from'), 0), to: numberOr(url.searchParams.get('to'), Infinity) }), scan } }),
      'GET /runs': async ({ url }) => ({ json: index.runs({ skill: url.searchParams.get('skill') ?? '', from: numberOr(url.searchParams.get('from'), 0), to: numberOr(url.searchParams.get('to'), Infinity) }) }),
    },
    stop() {
      for (const timer of timers) { clearTimeout(timer); clearInterval(timer); }
      worker?.terminate();
    },
  };
}
