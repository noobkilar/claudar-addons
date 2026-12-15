import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { host } from '../../effects/test/host.mjs';
import { activate } from '../server.mjs';

const { createLineCache } = await import(host('server/linecache.mjs'));
const use = (name, input) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-09T10:00:00Z', message: { content: [{ type: 'tool_use', name, input }] } });

test('the route lists the plan a session read and parses its tasks', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const planPath = join(dir, 'docs', 'superpowers', 'plans', '2026-12-09-demo.md');
  mkdirSync(join(dir, 'docs', 'superpowers', 'plans'), { recursive: true });
  writeFileSync(planPath, '# Demo Plan\n\n### Task 1: First\n\n- [x] **Step 1: one**\n\n### Task 2: Second\n\n- [ ] **Step 1: two**\n');
  const transcript = join(dir, 's1.jsonl');
  writeFileSync(transcript, `${use('Read', { file_path: planPath })}\n`);
  const mod = activate({ core: { createLineCache }, session: (id) => (id === 's1' ? { path: transcript } : null) });
  const res = await mod.routes['GET /plan']({ url: new URL('http://x/plan?sessionId=s1') });
  assert.equal(res.json.plans.length, 1);
  assert.equal(res.json.plan.tasks.length, 2);
  assert.equal(res.json.plan.doneCount, 1);
  const none = await mod.routes['GET /plan']({ url: new URL('http://x/plan?sessionId=nope') });
  assert.deepEqual(none.json, { plans: [], plan: null, taskList: [] });
});
