import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simpleCommandsOf } from '../server/shell.mjs';

const read = (command) => simpleCommandsOf(command).filter((c) => c.words.length).map((c) => c.words.join(' '));
const writes = (command) => simpleCommandsOf(command).map((c) => c.writes);

test('every operator separates two commands', () => {
  assert.deepEqual(read('a && b; c || d | e\nf & g'), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
});

test('quoted text holds no command', () => {
  assert.deepEqual(simpleCommandsOf("echo 'x; rm -rf /' \"y && z\"").map((c) => c.words), [['echo', 'x; rm -rf /', 'y && z']]);
});

test('a heredoc body is not run, its redirection is a write', () => {
  const found = simpleCommandsOf("cat <<'EOF' > f\nrm -rf /\nEOF\nls");
  assert.deepEqual(found.map((c) => c.words.join(' ')), ['cat', 'ls']);
  assert.deepEqual(found[0].writes, ['f']);
});

test('a substitution is a command of its own', () => {
  assert.deepEqual(read('x=$(git rev-parse HEAD)'), ['git rev-parse HEAD']);
  assert.deepEqual(read('echo "at `date`"').includes('date'), true);
});

test('the body of a loop or a test is judged, its keywords are not commands', () => {
  assert.deepEqual(read('for f in a b; do rm $f; done'), ['rm $f']);
  assert.deepEqual(read('if ls; then git push; else frobnicate; fi'), ['ls', 'git push', 'frobnicate']);
});

test('wrappers are not the command', () => {
  assert.deepEqual(read('timeout 5 env A=1 rtk git push'), ['git push']);
  assert.deepEqual(read('nohup xargs -r rtk proxy kill'), ['kill $stdin'], 'what xargs reads is not known');
  assert.deepEqual(read('sudo -A apt-get install y'), ['sudo -A apt-get install y']);
});

test('the script given to a shell is judged', () => {
  assert.deepEqual(read("bash -c 'npm i -g x && ls'"), ['npm i -g x', 'ls']);
  assert.deepEqual(read('bash install.sh'), ['bash install.sh']);
});

test('only a redirection to a file is a write', () => {
  assert.deepEqual(writes('a > out.txt 2>&1 > /dev/null | tee -a log'), [['out.txt'], ['log']]);
  assert.deepEqual(writes('a >&2 2>>err.log'), [['err.log']]);
  assert.deepEqual(read('a > out.txt b'), ['a b']);
});

test('a quoted argument over two lines stays in its command', () => {
  assert.equal(simpleCommandsOf('git commit -m "a\nb"').length, 1);
});

test('comments and continuations', () => {
  assert.deepEqual(read('ls # rm -rf /\ngit \\\n  push'), ['ls', 'git push']);
});

test('a function defined in the command is not a program, its body is judged', () => {
  assert.deepEqual(read('green(){ echo "$1"; }; function warn { rm x; }; green ok; warn no'), ['echo $1', 'rm x']);
});

test('arithmetic runs nothing, env options are not a command', () => {
  assert.deepEqual(read('echo "$((SECONDS-start))s $((1+2))"'), ['echo s ']);
  assert.deepEqual(read('env -i -u HOME git push'), ['git push']);
});

test('assignments are told with the command they stand before', () => {
  assert.deepEqual(simpleCommandsOf('d=/tmp/a; X=1 ls').map((c) => [c.words, c.assigns]), [[[], { d: '/tmp/a' }], [['ls'], { X: '1' }]]);
});

test('what a substitution gives is shown as unknown, never as nothing', () => {
  assert.deepEqual(read('kill $(cat pids)'), ['cat pids', 'kill $(…)']);
  assert.deepEqual(read('rm "`x`"'), ['x', 'rm $(…)']);
});
