import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusOf } from '../status.mjs';

const project = (root, behind = 0) => ({ root, commonDir: `${root}/.git`, label: root.split('/').at(-1), installed: { build: '4', at: null }, latest: { build: String(4 + behind) }, behind, fetchedAt: null, catchUp: behind ? 'git pull --ff-only' : null });
const base = { source: null, covers: [], projects: new Map(), home: '/home/dev', isStale: () => false };
const rows = [{ sessionId: 's1', cwd: '/w/web', startedAt: 'a', title: 'One' }, { sessionId: 's2', cwd: '/w/none', startedAt: 'b' }];

test('with git alone, a session has its project and the personal folder', () => {
  const { layers, sessions, updates } = statusOf({ ...base, rows, projects: new Map([['/w/web', project('/w/web', 3)], ['/w/none', null]]), isStale: (key, at) => key === 'project:/w/web' && at === 'a' });
  assert.deepEqual(Object.keys(layers), ['project:/w/web', 'personal']);
  assert.equal(layers['project:/w/web'].behind, 3);
  assert.deepEqual(sessions, {
    s1: { title: 'One', layers: ['project:/w/web', 'personal'], staleLayers: ['web'], canUpdate: false },
    s2: { title: null, layers: ['personal'], staleLayers: [], canUpdate: false },
  });
  assert.equal(updates.size, 0);
});

test('the team command adds its layers, and what it covers is no longer judged by git', () => {
  const update = { cwd: '/t', command: ['bash', 'setup.sh'], script: null };
  const source = { layers: { base: { label: 'Base', installed: { build: '1.2', at: null }, latest: { build: '1.3' }, behind: 1 } }, sessions: { s1: { layers: ['base'], staleLayers: ['base'], update } } };
  const { layers, sessions, updates } = statusOf({ ...base, rows, source, covers: ['~/.claude'], projects: new Map([['/w/web', project('/w/web')]]), isStale: () => true });
  assert.deepEqual(Object.keys(layers), ['source:base', 'project:/w/web']);
  assert.deepEqual(sessions.s1, { title: 'One', layers: ['source:base', 'project:/w/web'], staleLayers: ['Base', 'web'], canUpdate: true });
  assert.deepEqual(sessions.s2, { title: null, layers: [], staleLayers: [], canUpdate: false });
  assert.deepEqual([...updates], [['s1', update]]);
});

test('a covered folder takes the projects inside it, not a neighbour with the same start', () => {
  const projects = new Map([['/w/web', project('/w/web')], ['/w/none', project('/w/none')]]);
  assert.deepEqual(statusOf({ ...base, rows, projects, covers: ['/w/we', '/w/none'] }).sessions.s1.layers, ['project:/w/web', 'personal']);
  assert.deepEqual(statusOf({ ...base, rows, projects, covers: ['/w/we', '/w/none'] }).sessions.s2.layers, ['personal']);
});
