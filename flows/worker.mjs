import { parentPort, workerData } from 'node:worker_threads';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openFlowsIndex } from './index.mjs';
import { depsFrom } from './deps.mjs';

const index = openFlowsIndex(workerData.dbPath, await depsFrom((name) => import(pathToFileURL(join(workerData.claudarDir, 'server', name)).href)));
parentPort.on('message', (root) => {
  try {
    parentPort.postMessage({ ok: true, result: index.scan(root) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String(err?.message ?? err) });
  }
});
