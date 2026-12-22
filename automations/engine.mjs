import { randomBytes } from 'node:crypto';

// A refused rule: the route answers it with a 400 and this message.
export class Invalid extends Error {}

const EVENTS = new Set(['turn_end', 'blocked', 'reply_matches', 'session_closed']);
const ACTIONS = new Set(['start', 'prompt', 'notify']);
const MAX_FIRES_PER_HOUR = 10;
// Across every rule: a misconfigured set cannot open sessions faster than this.
const MAX_TOTAL_FIRES_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
const MAX_REPLY_IN_PROMPT = 4000;
const MAX_STEPS = 5;
const WORKING = new Set(['working']);
const AT_REST = new Set(['idle', 'done']);

const text = (v, max = 20_000) => (typeof v === 'string' ? v.slice(0, max) : '');

export const stepsOf = (rule) => [rule.then ?? []].flat();

function validateStep(step, when) {
  if (!ACTIONS.has(step?.action)) throw new Invalid('unknown action');
  if (step.action !== 'notify' && !text(step.prompt).trim()) throw new Invalid('prompt required');
  // An unscoped rule that starts or prompts a session would fire on the sessions it creates.
  // A close is a click each time, so it cannot chain on its own.
  if (step.action !== 'notify' && when.event !== 'session_closed' && ![when.sessionId, when.subjectKey, when.repo].some((v) => text(v).trim())) throw new Invalid('a start or prompt rule needs a session, a subject or a repo');
  return { action: step.action, repo: text(step.repo, 100) || null, prompt: text(step.prompt) || null, title: text(step.title, 60) || null, text: text(step.text, 300) || null };
}

export function validateRule(input) {
  const when = input?.when ?? {};
  if (!EVENTS.has(when.event)) throw new Invalid('unknown event');
  if (when.event === 'reply_matches' && !text(when.pattern).trim()) throw new Invalid('pattern required');
  const steps = stepsOf(input);
  if (!steps.length || steps.length > MAX_STEPS) throw new Invalid(`1 to ${MAX_STEPS} actions`);
  const then = steps.map((step) => validateStep(step, when));
  if (when.event !== 'session_closed' && then.filter((s) => s.action === 'prompt').length > 1) throw new Invalid('one prompt per rule');
  return {
    id: /^[0-9a-f]{8}$/.test(input.id ?? '') ? input.id : randomBytes(4).toString('hex'),
    name: text(input.name, 120) || 'Automatisme',
    isEnabled: input.isEnabled !== false,
    once: input.once === true,
    when: { event: when.event, subjectKey: text(when.subjectKey, 200) || null, sessionId: text(when.sessionId, 64) || null, repo: text(when.repo, 100) || null, pattern: text(when.pattern, 500) || null },
    then,
  };
}

export function saveRule(rules, input) {
  const rule = validateRule(input);
  const at = rules.findIndex((r) => r.id === rule.id);
  if (!rule.isEnabled && rules[at]?.stopped) rule.stopped = rules[at].stopped;
  if (at >= 0) rules[at] = rule;
  else rules.push(rule);
  return rule;
}

const fill = (template, ctx) => String(template ?? '').replace(/\{\{(title|session|lastReply|subject)\}\}/g, (_, k) => ({ title: ctx.title, session: ctx.sessionId, lastReply: ctx.lastReply.slice(0, MAX_REPLY_IN_PROMPT), subject: ctx.subject?.label ?? ctx.subject?.key ?? '' })[k] ?? '');

// Claude Code reads a first character as a mode: `!` runs a shell, `/` a command, `#` and `&` others.
// Only a command spelled out in the rule may open a message with one.
function asMessage(template, filled) {
  const message = filled.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  if (!/^\s*[!/#&]/.test(message) || /^\s*\/[\w:-]+(\s|$)/.test(template)) return message;
  return `Automatisme :\n${message}`;
}

// Watches state transitions: a turn ends when a session leaves `working` for idle or done.
export function createAutomations({ rules, actions, now = Date.now, lastReplyOf, onFired = () => {}, pending = {}, savePending = () => {}, isClosing = () => false, repoOf = () => null }) {
  const previous = new Map();
  const fires = new Map();
  // A turn Claudar started itself is not a turn_end to act on. The mark expires: a turn too short
  // to be seen as working would otherwise swallow the next real one.
  const IGNORE_FOR_MS = 10 * 60_000;
  const ignored = new Map();
  const isIgnored = (sessionId) => {
    const at = ignored.get(sessionId);
    ignored.delete(sessionId);
    return at != null && Date.now() - at < IGNORE_FOR_MS;
  };
  const started = new Set();
  const allFires = [];
  // A `once` rule is switched off only after its fire succeeds, so it must not start a second one meanwhile.
  const running = new Set();
  const log = [];

  function matches(rule, row, event, lastReply) {
    const w = rule.when;
    if (!rule.isEnabled) return false;
    if (w.sessionId && w.sessionId !== row.sessionId) return false;
    if (w.subjectKey && w.subjectKey !== row.subject?.key) return false;
    if (w.repo && w.repo !== repoOf(row.cwd)) return false;
    if (w.event === 'session_closed' || event === 'session_closed') return w.event === event;
    // A session an automation started answers only rules that name it or its subject.
    if (started.has(row.pane) && !w.sessionId && !w.subjectKey) return false;
    if (w.event === 'blocked') return event === 'blocked';
    if (event !== 'turn_end') return false;
    if (w.event === 'reply_matches') {
      try {
        return new RegExp(w.pattern, 'i').test(lastReply);
      } catch {
        return lastReply.toLowerCase().includes(w.pattern.toLowerCase());
      }
    }
    return true;
  }

  function recentFires(id) {
    const recent = (fires.get(id) ?? []).filter((t) => now() - t < HOUR_MS);
    fires.set(id, recent);
    while (allFires.length && now() - allFires[0] >= HOUR_MS) allFires.shift();
    return recent;
  }

  function cappedUntil(id) {
    const lifts = [[recentFires(id), MAX_FIRES_PER_HOUR], [allFires, MAX_TOTAL_FIRES_PER_HOUR]]
      .filter(([times, max]) => times.length >= max)
      .map(([times, max]) => times[times.length - max] + HOUR_MS);
    return lifts.length ? new Date(Math.max(...lifts)).toISOString() : null;
  }

  const canFire = (rule) => !cappedUntil(rule.id) && !(rule.once && running.has(rule.id));

  const contextOf = (row) => ({ sessionId: row.sessionId, pane: row.pane, cwd: row.cwd, title: row.title, subject: row.subject, lastReply: (lastReplyOf(row.sessionId) ?? '').replace(/\s*(CLAUDAR|COCKPIT)-READY-TO-CLOSE\s*/g, '') });
  const promptOf = (step, ctx) => asMessage(step.prompt, fill(step.prompt, ctx));

  function stop(rule, reason) {
    rule.isEnabled = false;
    rule.stopped = { reason, at: new Date(now()).toISOString() };
  }

  // Counts against the caps, and switches off a rule that reaches its own.
  function spend(rule) {
    fires.get(rule.id).push(now());
    allFires.push(now());
    if (fires.get(rule.id).length < MAX_FIRES_PER_HOUR) return false;
    stop(rule, 'capped');
    return true;
  }

  // Looked up by id: the rule may have been saved again while it was running.
  function settle(id, error) {
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;
    if (error) {
      rule.lastError = error;
      if (rule.stopped?.reason === 'capped') rule.stopped.reason = 'error';
      return;
    }
    delete rule.lastError;
    if (rule.once) stop(rule, 'once');
  }

  async function run(rule, steps, ctx, isCapped) {
    const entry = { at: new Date(now()).toISOString(), ruleId: rule.id, name: rule.name, sessionId: ctx.sessionId, title: ctx.title, action: steps.map((s) => s.action).join('+'), ok: true };
    running.add(rule.id);
    try {
      for (const step of steps) {
        const result = await actions[step.action]({ ...step, prompt: step.prompt ? promptOf(step, ctx) : null, text: step.text ? fill(step.text, ctx) : null }, ctx);
        if (step.action === 'start' && result?.pane) started.add(result.pane);
        // The turn this prompt causes is the automation's own, not a new event.
        if (step.action === 'prompt') ignored.set(ctx.sessionId, Date.now());
      }
    } catch (err) {
      entry.ok = false;
      entry.error = String(err?.message ?? err);
    }
    running.delete(rule.id);
    settle(rule.id, entry.error);
    if (isCapped && !(entry.ok && rule.once)) entry.capped = true;
    log.push(entry);
    if (log.length > 50) log.shift();
    onFired(entry);
  }

  const isPrompt = (step) => step.action === 'prompt';

  const isHeld = (rule) => rule.once && Object.entries(pending).some(([sessionId, ids]) => ids.includes(rule.id) && isClosing(sessionId));

  return {
    ignoreNextTurn: (sessionId) => ignored.set(sessionId, Date.now()),
    markStarted: (pane) => started.add(pane),
    log: () => [...log],
    cappedUntil,
    // The close check is about to be sent: returns the messages it has to list. The rules chosen
    // here are remembered for when the tab is gone, so asking again does not count twice.
    beginClose(row) {
      const chosen = pending[row.sessionId]
        ? rules.filter((rule) => pending[row.sessionId].includes(rule.id))
        : rules.filter((rule) => matches(rule, row, 'session_closed', '') && canFire(rule) && !isHeld(rule));
      if (!pending[row.sessionId]) {
        for (const rule of chosen) spend(rule);
        if (!chosen.length) return [];
        pending[row.sessionId] = chosen.map((rule) => rule.id);
        savePending();
      }
      const ctx = contextOf(row);
      return chosen.flatMap((rule) => stepsOf(rule).filter(isPrompt).map((step) => promptOf(step, ctx)));
    },
    async endClose(row) {
      const ids = pending[row.sessionId];
      if (!ids) return;
      delete pending[row.sessionId];
      savePending();
      const ctx = contextOf(row);
      // Its prompts already went out with the close check.
      for (const rule of rules.filter((r) => ids.includes(r.id))) await run(rule, stepsOf(rule).filter((s) => !isPrompt(s)), ctx, false);
    },
    cancelClose(sessionId) {
      if (!pending[sessionId]) return;
      delete pending[sessionId];
      savePending();
    },
    // Keeps up with the sessions without firing, so nothing that happened meanwhile fires later.
    observe(rows) {
      for (const row of rows) previous.set(row.sessionId, row.status);
    },
    async onRows(rows) {
      for (const row of rows) {
        const before = previous.get(row.sessionId);
        previous.set(row.sessionId, row.status);
        if (!before || before === row.status) continue;
        let event = null;
        if (row.status === 'blocked') event = 'blocked';
        else if (WORKING.has(before) && AT_REST.has(row.status)) {
          if (isIgnored(row.sessionId)) continue;
          event = 'turn_end';
          if (isClosing(row.sessionId)) continue;
        }
        if (!event) continue;
        const lastReply = event === 'turn_end' ? lastReplyOf(row.sessionId) ?? '' : '';
        for (const rule of rules) {
          if (matches(rule, row, event, lastReply) && canFire(rule)) await run(rule, stepsOf(rule), contextOf(row), spend(rule));
        }
      }
    },
  };
}
