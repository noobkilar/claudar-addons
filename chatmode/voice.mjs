import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const runtimeDir = () => process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
// The speech bubble's CHATMODE_STALE_S: a live file not rewritten for that long means the source is off.
const STALE_MS = 2000;
const POLL_MS = 250;
const MAX_TURNS = 20;
export const ACTIONS = new Set(['mute', 'unmute', 'stop_speaking', 'language', 'answer', 'switch', 'faster', 'slower', 'rescan', 'quit']);

function readLive(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export function createVoice({
  Tail,
  config = {},
  liveDir = join(runtimeDir(), config.speechDir || 'chatmode-speech', 'live'),
  controlPath = join(runtimeDir(), config.socket || 'chatmode.sock'),
  logPath = join(process.env.CLAUDAR_CHATMODE_STATE || config.stateDir || join(homedir(), '.local', 'state', 'chatmode'), 'log.jsonl'),
  now = Date.now,
  startCommand = ['chatmode', 'start'],
} = {}) {
  const voice = new EventEmitter();
  const turns = [];
  const logTail = new Tail(logPath);
  let current = { chatmode: { isOn: false }, dictation: { state: 'off', level: null }, turns };
  let lastKey = '';
  let timer = null;

  const isFresh = (live) => live && typeof live.at === 'number' && now() - live.at * 1000 <= STALE_MS;

  function refresh() {
    const chat = readLive(join(liveDir, 'chatmode.json'));
    const dict = readLive(join(liveDir, 'voice.json'));
    for (const line of logTail.read()) {
      if (!line.transcript) continue;
      turns.push({ at: line.at, transcript: line.transcript, pane: line.pane ?? null, decision: line.decision ?? null });
    }
    if (turns.length > MAX_TURNS) turns.splice(0, turns.length - MAX_TURNS);
    const d = chat?.detail ?? {};
    const sessions = Array.isArray(d.sessions) ? d.sessions : [];
    current = {
      chatmode: isFresh(chat)
        ? { isOn: true, state: chat.state, level: chat.level ?? null, session: d.session ?? null, pane: sessions.find((s) => s.name === d.session)?.pane ?? null, muted: d.muted === true, speaking: d.speaking === true, rate: d.rate ?? null, language: d.language ?? null, sessions, question: d.question ?? null, warning: d.warning ?? null }
        : { isOn: false },
      dictation: isFresh(dict) ? { state: dict.state, level: dict.level ?? null } : { state: 'off', level: null },
      turns: [...turns],
    };
    const key = JSON.stringify(current);
    if (key !== lastKey) {
      lastKey = key;
      voice.emit('voice', current);
    }
    return current;
  }

  function control(action, fields = {}) {
    if (!ACTIONS.has(action)) return Promise.resolve(false);
    const safe = Object.fromEntries(Object.entries(fields).filter(([k, v]) => /^[a-z_]{1,20}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v)));
    return new Promise((resolve) => {
      const socket = createConnection(controlPath);
      const done = (ok) => {
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(1500, () => done(false));
      socket.on('error', () => done(false));
      socket.on('connect', () => socket.end(`${JSON.stringify({ control: action, ...safe })}\n`, () => done(true)));
    });
  }

  function start() {
    return new Promise((resolve) => {
      const child = spawn(startCommand[0], startCommand.slice(1), { stdio: 'ignore', detached: true });
      child.on('error', () => resolve(false));
      child.on('exit', (code) => resolve(code === 0));
      child.unref();
    });
  }

  voice.refresh = refresh;
  voice.state = () => current;
  voice.control = control;
  voice.start = start;
  voice.run = () => {
    if (timer) return;
    timer = setInterval(() => {
      try {
        refresh();
      } catch {}
    }, POLL_MS);
  };
  voice.stop = () => clearInterval(timer);
  return voice;
}
