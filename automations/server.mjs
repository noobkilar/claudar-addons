import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Invalid, createAutomations, saveRule } from './engine.mjs';

const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

// Rules that fire an action when a session ends a turn, blocks, matches a reply or closes.
// Kept in the addon's own folder; a first run takes over what Claudar saved in its own state.
export function activate(claudar) {
  const file = join(claudar.dataDir, 'automations.json');
  const stored = readJson(file);
  const rules = Array.isArray(stored?.rules) ? stored.rules : claudar.savedState('automations') ?? [];
  const pending = stored?.closePending && typeof stored.closePending === 'object' ? stored.closePending : claudar.savedState('closePending') ?? {};
  const persist = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify({ rules, closePending: pending }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  if (!existsSync(file)) persist();

  const engine = createAutomations({
    rules,
    pending,
    savePending: persist,
    lastReplyOf: (sessionId) => claudar.lastReply(sessionId),
    isClosing: (sessionId) => claudar.isClosing(sessionId),
    repoOf: claudar.core.repoNameOf,
    onFired: (entry) => { persist(); claudar.broadcast('fired', entry); },
    actions: {
      start: async (a, ctx) => claudar.start({ repo: a.repo, cwd: a.repo ? undefined : ctx.cwd ?? claudar.session(ctx.sessionId)?.cwd, prompt: a.prompt, label: a.title || `Suite de ${ctx.title}` }),
      prompt: async (a, ctx) => claudar.prompt(ctx.pane, a.prompt),
      notify: async (a, ctx) => claudar.notify({ title: ctx.title, text: a.text || 'Automatisme déclenché' }),
    },
  });
  const withCap = (rule) => ({ ...rule, cappedUntil: rule.isEnabled ? engine.cappedUntil(rule.id) : null });
  const refused = (err) => {
    if (!(err instanceof Invalid)) throw err;
    return { status: 400, json: { code: 'bad_request', message: err.message } };
  };

  return {
    routes: {
      'GET /rules': async () => ({ json: { rules: rules.map(withCap), log: engine.log() } }),
      'POST /rules': async ({ body }) => {
        try {
          const rule = saveRule(rules, body);
          persist();
          return { json: withCap(rule) };
        } catch (err) { return refused(err); }
      },
      'POST /rules/delete': async ({ body }) => {
        const at = rules.findIndex((r) => r.id === body?.id);
        if (at >= 0) rules.splice(at, 1);
        persist();
        return { status: 204 };
      },
      'GET /repos': async () => ({ json: { repos: claudar.repos() } }),
    },
    hooks: {
      rows: (rows) => engine.onRows(rows).catch(() => {}),
      ownTurn: (sessionId) => engine.ignoreNextTurn(sessionId),
      closeCheck: (row) => engine.beginClose(row),
      closed: (row) => engine.endClose(row),
      closeCancelled: (sessionId) => engine.cancelClose(sessionId),
      cleared: ({ from, to }) => {
        let isMoved = false;
        for (const rule of rules) {
          if (!from.includes(rule.when.sessionId)) continue;
          rule.when.sessionId = to;
          isMoved = true;
        }
        if (isMoved) persist();
      },
    },
  };
}
