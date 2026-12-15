import { host } from './host.mjs';
await import(host('test/tmp.mjs'));
import './effects-core.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStatusHistory } from '../server/statushistory.mjs';

test('keeps only changes, in time order, and survives a restart', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sh-')), 'h.jsonl');
  const h = createStatusHistory({ file });
  h.record('mr:a!1', 'opened', '2026-12-09T10:00:00Z');
  h.record('mr:a!1', 'opened', '2026-12-09T10:05:00Z');
  h.record('mr:a!1', 'merged', '2026-12-09T11:00:00Z');
  h.record('jira:ABC-1', 'In Development', '2026-12-09T09:00:00Z');
  h.record('jira:ABC-1', 'New', '2026-12-08T09:00:00Z');
  assert.deepEqual(h.changes('mr:a!1'), [{ at: '2026-12-09T10:00:00Z', value: 'opened' }, { at: '2026-12-09T11:00:00Z', value: 'merged' }]);
  assert.deepEqual(h.changes('jira:ABC-1').map((c) => c.value), ['New', 'In Development']);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 4);
  const again = createStatusHistory({ file });
  assert.deepEqual(again.changes('mr:a!1').map((c) => c.value), ['opened', 'merged']);
  assert.deepEqual(again.changes('nope'), []);
});
