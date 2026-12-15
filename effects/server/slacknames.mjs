import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

// Slack names Claudar has seen in any session, kept on disk: a session that only posts to a
// channel never sees its name (slack_send_message answers with the id), but another session that
// searched or read that channel did. Claudar holds no Slack token, so this is its only source.
export function createSlackNames({ file }) {
  let names = {};
  try { names = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch {}
  const save = () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(names, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };
  return {
    get: (id) => names[id] ?? null,
    learn(map) {
      let isChanged = false;
      for (const [id, name] of map) if (name && names[id] !== name) { names[id] = name; isChanged = true; }
      if (isChanged) save();
    },
  };
}
