// A shell command read as the simple commands it runs, and the files each one redirects into.

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '!', '{', '}', 'esac']);
const SHELLS = new Set(['bash', 'sh', 'zsh']);

// How many words of a wrapper stand before the command it runs.
const WRAPPERS = {
  nohup: () => 1,
  time: (w) => 1 + optionCount(w.slice(1)),
  exec: () => 1,
  env: (w) => 1 + envOptions(w.slice(1)),
  command: (w) => (/^-[vV]$/.test(w[1] ?? '') ? 0 : 1 + optionCount(w.slice(1))),
  timeout: (w) => 1 + optionCount(w.slice(1)) + 1,
  xargs: (w) => 1 + optionCount(w.slice(1)),
  rtk: (w) => (w[1] === 'proxy' ? 2 : ['git', 'gh', 'grep', 'ls', 'npm', 'npx', 'cargo', 'go', 'pytest', 'jest', 'playwright', 'vitest', 'docker', 'kubectl', 'curl', 'glab', 'wc', 'find', 'diff'].includes(w[1]) ? 1 : 0),
};

function envOptions(words) {
  let n = 0;
  while (words[n]?.startsWith('-')) n += words[n] === '-u' ? 2 : 1;
  return n;
}

function optionCount(words) {
  let n = 0;
  while (words[n]?.startsWith('-')) n += /^-[nIskaPLE]$/.test(words[n]) ? 2 : 1;
  return n;
}

// The index after the closing character, skipping quoted text and nested pairs.
function endOf(text, from, close) {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    const heredoc = close === ')' && c === '<' && text[i + 1] === '<' && /^<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1/.exec(text.slice(i));
    if (heredoc) {
      // The body is text: its quotes and parentheses close nothing.
      const end = new RegExp(`\\n[ \\t]*${heredoc[2]}(?=\\n|\\)|$)`, 'g');
      end.lastIndex = i;
      i = end.exec(text) ? end.lastIndex - 1 : text.length;
    } else if (c === '\\' && close !== "'") i++;
    else if (close === ')' && (c === "'" || c === '"')) i = endOf(text, i + 1, c) - 1;
    else if (close === ')' && c === '(') depth++;
    else if (c === close && --depth === 0) return i + 1;
  }
  return text.length;
}

function scan(text, found, functions = new Set()) {
  let words = [];
  let writes = [];
  let word = null;
  let isTarget = false;
  let isInputTarget = false;
  let heredocs = [];
  const add = (s) => { word = (word ?? '') + s; };
  const endWord = () => {
    if (word === null) return;
    if (isTarget) writes.push(word);
    else if (!isInputTarget) words.push(word);
    word = null;
    isTarget = false;
    isInputTarget = false;
  };
  const endCommand = () => {
    endWord();
    if (words[0] === 'function' && words[1]) {
      functions.add(words[1]);
      words = words.slice(2);
    }
    emit(words, writes, found, functions);
    words = [];
    writes = [];
  };
  const substitution = (from, close) => {
    add('$(…)');
    const end = endOf(text, from, close);
    found.push(scope('enter'));
    scan(text.slice(from, end - 1), found, functions);
    found.push(scope('leave'));
    return end;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') {
      if (text[i + 1] !== '\n') add(text[i + 1] ?? '');
      i++;
    } else if (c === "'") {
      const end = endOf(text, i + 1, "'");
      add(text.slice(i + 1, end - 1));
      i = end - 1;
    } else if (c === '"') {
      add('');
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\') add(text[++i] ?? '');
        else if (text.startsWith('$((', i)) i = endOf(text, i + 2, ')') - 1;
        else if (text[i] === '$' && text[i + 1] === '(') i = substitution(i + 2, ')') - 1;
        else if (text[i] === '`') i = substitution(i + 1, '`') - 1;
        else add(text[i]);
      }
    } else if (text.startsWith('$((', i)) {
      add('');
      i = endOf(text, i + 2, ')') - 1;
    } else if (c === '$' && text[i + 1] === '(') {
      add('');
      i = substitution(i + 2, ')') - 1;
    } else if (c === '`') {
      add('');
      i = substitution(i + 1, '`') - 1;
    } else if (c === '(' && text[i + 1] === '(' && word === null) {
      i = endOf(text, i + 1, ')') - 1;
    } else if ((c === '<' || c === '>') && text[i + 1] === '(') {
      add('');
      i = substitution(i + 2, ')') - 1;
    } else if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      const m = /^<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1/.exec(text.slice(i));
      if (!m) { add(c); continue; }
      endWord();
      heredocs.push(m[2]);
      i += m[0].length - 1;
    } else if (c === '<') {
      endWord();
      isInputTarget = true;
    } else if (c === '>' && text[i - 1] === '<') {
      // `<>` opens for reading too: what follows is where input comes from.
    } else if (c === '>') {
      if (word !== null && /^\d$/.test(word)) word = null;
      else endWord();
      if (text[i + 1] === '>') i++;
      if (text[i + 1] === '&') {
        const fd = /^&\d+-?/.exec(text.slice(i + 1));
        if (fd) { i += fd[0].length; continue; }
        i++;
      }
      isTarget = true;
    } else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === '\n') {
      endCommand();
      for (const tag of heredocs) {
        const close = new RegExp(`\\n[ \\t]*${tag}(?=\\n|$)`, 'g');
        close.lastIndex = i;
        i = close.exec(text) ? close.lastIndex : text.length;
      }
      heredocs = [];
    } else if (c === '(' && word !== null && !words.length && /^[ \t]*\)/.test(text.slice(i + 1))) {
      functions.add(word);
      word = null;
      i = text.indexOf(')', i);
    } else if (c === '&' && text[i + 1] === '>') {
      endWord();
    } else if (c === '(' || c === ')') {
      endCommand();
      found.push(scope(c === '(' ? 'enter' : 'leave'));
    } else if (';|&'.includes(c)) endCommand();
    else if (c === ' ' || c === '\t') endWord();
    else add(c);
  }
  endCommand();
}

function emit(allWords, writes, found, functions) {
  let words = allWords;
  let isFed = false;
  const assigns = {};
  for (;;) {
    for (;;) {
      const assigned = /^(\w+)\+?=([\s\S]*)$/.exec(words[0] ?? '');
      if (!assigned && !KEYWORDS.has(words[0])) break;
      if (assigned) assigns[assigned[1]] = assigned[2];
      // A `cd` inside a block stays inside it.
      if (['if', 'while', 'until'].includes(words[0])) found.push(scope('enter'));
      if (words[0] === 'fi' || words[0] === 'done' || words[0] === 'esac') found.push(scope('leave'));
      words = words.slice(1);
    }
    const skip = WRAPPERS[words[0]]?.(words);
    if (!skip) break;
    if (words[0] === 'xargs') isFed = true;
    words = words.slice(skip);
  }
  // `for x in …` and `case x in` only name what their body runs on; a function call runs a body already judged.
  if (words[0] === 'for' || words[0] === 'case') found.push(scope('enter'));
  if (words[0] === 'for' || words[0] === 'case' || functions.has(words[0])) words = [];
  if (SHELLS.has(words[0]) && words[1] === '-c' && words[2]) {
    found.push(scope('enter'));
    scan(words[2], found, functions);
    found.push(scope('leave'));
    words = [];
  }
  const targets = words[0] === 'tee' ? [...writes, ...words.slice(1).filter((w) => !w.startsWith('-'))] : writes;
  const files = targets.filter((w) => w && !w.startsWith('/dev/'));
  const text = words.join(' ');
  // What xargs reads becomes operands nobody can know here.
  if (isFed && words.length) words = [...words, '$stdin'];
  if (words.length || files.length || Object.keys(assigns).length) found.push({ words, writes: files, text, assigns });
}

const scope = (move) => ({ words: [], writes: [], text: '', assigns: {}, move });

export function simpleCommandsOf(command) {
  const found = [];
  scan(String(command ?? ''), found);
  return found;
}
