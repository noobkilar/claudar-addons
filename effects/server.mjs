import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { use } from './server/core.mjs';
import { effectsOf, draftPrompt, attachWorktreeState, jiraDraftFile, jiraObservationsOf, jiraStatusesOf, latestDraftIdsOf, observedChanges, settleActions } from './server/effects.mjs';
import { createDraftTrace } from './server/drafttrace.mjs';
import { createDraftClaims } from './server/draftclaims.mjs';
import { createBranchState } from './server/branchstate.mjs';
import { createStatusHistory } from './server/statushistory.mjs';
import { createSlackNames } from './server/slacknames.mjs';
import { nameSlack, slackWritable } from './server/slacktext.mjs';
import { createRules, scopesOf } from './server/rules.mjs';
import { publishRules } from './server/publish.mjs';
import { groupTitleOf } from './server/groups.mjs';
import { repoHookFile, repoHooks } from './server/repohooks.mjs';

const LOCAL_DRAFTS = { jira_draft: () => 'jira', slack_local: () => 'slack', gmail_local: () => 'gmail', ticket_draft: (e) => e.ref?.tracker };
const SLACK_KINDS = new Set(['slack_local', 'slack_draft', 'slack_message']);
const cancelKeyOf = (e) => `slack:${e.ref?.draftId ?? e.id}`;
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };

export function activate(claudar) {
  const { core } = claudar;
  use(core);
  const { draftsDir, journalDir, dataDir } = claudar;
  mkdirSync(draftsDir, { recursive: true });
  // A file no transcript claims is guessed to be of a session working when it appeared, the one that
  // acted last; with none working, of one active in the last 5 minutes. Several candidates: unsure.
  const ACTIVE_MS = 5 * 60_000;
  const liveRows = () => claudar.rows().filter((r) => r.sessionId && r.pane);
  const sessionWritingNow = () => {
    const live = liveRows();
    const working = live.filter((r) => r.status === 'working');
    const candidates = working.length ? working : live.filter((r) => Date.now() - Date.parse(r.lastActivityAt) <= ACTIVE_MS);
    const [latest] = candidates.sort((a, b) => String(b.lastActivityAt ?? '').localeCompare(String(a.lastActivityAt ?? '')));
    return latest ? { sessionId: latest.sessionId, isAmbiguous: candidates.length > 1 } : null;
  };
  const claims = createDraftClaims({
    sessions: () => liveRows().flatMap(({ sessionId }) => { const path = claudar.session(sessionId)?.path; return path ? [{ sessionId, path }] : []; }),
    createLineCache: core.createLineCache,
    subagentsOf: core.subagentsOf,
  });
  const draftTrace = createDraftTrace({ dir: draftsDir, journal: join(journalDir, 'drafts-log.jsonl'), attribute: sessionWritingNow, claims });
  draftTrace.prune();
  draftTrace.start();
  const pruning = setInterval(() => draftTrace.prune(), 86_400_000);
  pruning.unref();
  const slackNames = createSlackNames({ file: join(journalDir, 'slack-names.json') });
  const mrStates = core.createForgeState();
  const branchStates = createBranchState();
  const statusHistory = createStatusHistory({ file: join(journalDir, 'status-history.jsonl') });

  const configDir = claudar.configDir ?? join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'claudar');
  const rules = createRules({ file: join(configDir, 'effects.json') });
  let isPublishing = false;
  // A send already ordered, until the draft changes: given again only once the session is idle and
  // had time to run it.
  const RESEND_MS = 10 * 60_000;
  const ordered = new Map();
  const orderKeyOf = (sessionId, effect) => `${sessionId}\n${effect.object}`;
  const isSending = (sessionId, effect) => {
    const order = ordered.get(orderKeyOf(sessionId, effect));
    if (!order || order.text !== (effect.rawText ?? effect.text)) return false;
    return Date.now() - order.at < RESEND_MS || claudar.rows().some((r) => r.sessionId === sessionId && r.status === 'working');
  };
  const settings = () => ({ ...rules.config(), rules: rules.list() });
  const cancelledFile = join(dataDir, 'cancelled-drafts.json');
  const cancelledDrafts = () => ({ ...claudar.savedState('cancelledDrafts'), ...readJson(cancelledFile) });
  const cancel = (effect) => {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(cancelledFile, JSON.stringify({ ...readJson(cancelledFile), [cancelKeyOf(effect)]: new Date().toISOString() }));
  };

  // A draft file Claudar may rewrite or delete: under its own drafts folder, no detour.
  const isDraftFileOf = (effect) => {
    const file = String(effect.ref?.file ?? '');
    const sub = LOCAL_DRAFTS[effect.kind]?.(effect);
    if (!sub) return false;
    const isNamed = effect.kind === 'jira_draft' ? Boolean(jiraDraftFile(file)) : /\.md$/.test(file);
    return isNamed && resolve(file) === file && file.startsWith(`${join(draftsDir, sub)}/`);
  };
  const cwdOf = (sessionId) => {
    const session = claudar.session(String(sessionId ?? ''));
    return session?.cwd ?? (session?.path ? core.transcriptFacts(session.path).cwd : null);
  };
  // A session's own actions, oldest first: the transcript's and the draft trace's. With an agent id,
  // that subagent's alone. `withAgents` also reads them all, to find the draft a click names.
  function effectsView(sessionId, agentId, { withAgents = false } = {}) {
    const session = claudar.session(String(sessionId ?? ''));
    if (!session?.path) return { error: { status: 404, json: { code: 'unknown_session' } } };
    const agents = core.subagentsOf(session.path);
    if (agentId && !agents.some((a) => a.id === agentId)) return { error: { status: 404, json: { code: 'unknown_subagent' } } };
    const paths = agentId ? agents.filter((a) => a.id === agentId).map((a) => a.path) : [session.path, ...(withAgents ? agents.map((a) => a.path) : [])];
    const lines = paths.flatMap((p) => new core.Tail(p).read()).sort((a, b) => String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')));
    const readActions = () => settleActions([...effectsOf(lines, { knownNames: slackNames }), ...draftTrace.eventsFor(lines, agentId ? [] : [String(sessionId)])]
      .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? ''))));
    let actions = readActions();
    if (!agentId) {
      const openIds = latestDraftIdsOf(actions);
      if (draftTrace.catchUp(actions.filter((a) => LOCAL_DRAFTS[a.kind] && openIds.includes(a.id)), String(sessionId))) actions = readActions();
    }
    nameSlack(actions, slackNames.get);
    return { actions, lines };
  }
  // Status changes of what the session's actions touched, recorded on every read; only the ones the
  // session did not cause reach the panel, as « observé » entries of « Regrouper ».
  async function observedFor(actions, lines) {
    for (const o of jiraObservationsOf(lines)) statusHistory.record(`jira:${o.key}`, o.name, o.at);
    const objects = [...new Set(actions.map((a) => a.object))].filter((o) => /^(jira|mr):/.test(o));
    // An MR merged or closed by someone else shows only if its state is read: on every read, cached a minute.
    await Promise.all(objects.filter((o) => o.startsWith('mr:')).map((o) => liveStateOf(o, lines).catch(() => null)));
    return observedChanges(actions, Object.fromEntries(objects.map((o) => [o, statusHistory.changes(o)])));
  }
  // An MR's or a worktree's live state, read when its preview opens, and recorded for observedFor.
  async function liveStateOf(object, lines) {
    if (object.startsWith('mr:')) {
      const ref = core.liveRefOf(core.createForges(core.profile()), object);
      const mr = ref ? await mrStates.of(ref) : null;
      if (mr?.state) statusHistory.record(object, `${mr.state}${mr.isDraft ? ':draft' : ''}`, new Date().toISOString());
      return { mr };
    }
    if (object.startsWith('jira:')) return { jira: jiraStatusesOf(lines).get(object.slice(5)) ?? null };
    if (object.startsWith('worktree:')) {
      const actions = effectsOf(lines).filter((a) => a.object === object);
      attachWorktreeState(actions, (await claudar.worktrees().catch(() => null))?.rows ?? []);
      const byPath = new Map(actions.flatMap((a) => a.worktrees ?? []).map((w) => [w.path ?? w.name, w]));
      const list = [...byPath.values()];
      await Promise.all(list.filter((w) => w.isPresent).map(async (w) => {
        w.git = await branchStates.of(w.path);
        w.mr = w.git?.project && w.branch ? await mrStates.ofBranch({ forge: w.git.forge, project: w.git.project, host: w.git.host, branch: w.branch }) : null;
      }));
      return { worktrees: list, slot: actions.find((a) => a.slot)?.slot ?? null };
    }
    return {};
  }

  return {
    stop() {
      draftTrace.stop();
      clearInterval(pruning);
    },
    routes: {
      'GET /repo-hooks': async ({ url }) => ({ json: await repoHooks(cwdOf(url.searchParams.get('sessionId'))) }),
      'GET /repo-hooks/file': async ({ url }) => {
        const file = await repoHookFile(cwdOf(url.searchParams.get('sessionId')), String(url.searchParams.get('path') ?? ''));
        return file ? { json: file } : { status: 404, json: { code: 'unknown_file' } };
      },
      // What the session itself did outside itself, newest first; each subagent is read on its own.
      'GET /effects': async ({ url }) => {
        const view = effectsView(url.searchParams.get('sessionId'), url.searchParams.get('agentId'));
        if (view.error) return view.error;
        const { actions, lines } = view;
        const cancelled = cancelledDrafts();
        for (const a of actions) if (a.kind === 'slack_draft' && cancelled[cancelKeyOf(a)]) a.isCancelled = true;
        const latestDraftIds = latestDraftIdsOf(actions).filter((id) => {
          const a = actions.find((x) => x.id === id);
          return !a.ref?.file || existsSync(a.ref.file);
        });
        for (const a of actions) a.scopes = scopesOf(a);
        for (const a of actions) if (latestDraftIds.includes(a.id) && isSending(String(url.searchParams.get('sessionId')), a)) a.isSending = true;
        const { kept, hidden } = rules.apply(actions);
        const shown = kept.map((a) => ({ ...a, category: groupTitleOf(a.group) }));
        return { json: { actions: shown.reverse(), observed: await observedFor(actions, lines), latestDraftIds, hidden, ...settings() } };
      },
      'GET /live': async ({ url }) => {
        const view = effectsView(url.searchParams.get('sessionId'), url.searchParams.get('agentId'));
        if (view.error) return view.error;
        return { json: await liveStateOf(String(url.searchParams.get('object') ?? ''), view.lines) };
      },
      'POST /rule': async ({ body }) => (rules.add(body) ? { json: settings() } : { status: 400, json: { code: 'bad_rule' } }),
      'POST /rule/remove': async ({ body }) => {
        rules.remove(String(body?.match ?? ''));
        return { json: settings() };
      },
      'POST /config': async ({ body }) => {
        rules.configure(body);
        return { json: settings() };
      },
      'POST /publish': async () => {
        if (!rules.config().isAdmin) return { status: 403, json: { code: 'not_admin' } };
        if (isPublishing) return { status: 409, json: { code: 'already_publishing' } };
        isPublishing = true;
        try {
          const url = await publishRules({ rules: rules.own() });
          return url ? { json: { url } } : { status: 409, json: { code: 'nothing_to_publish' } };
        } catch (e) {
          return { status: 502, json: { code: 'publish_failed', message: String(e.stderr || e.message).slice(0, 300) } };
        } finally {
          isPublishing = false;
        }
      },
      // A click on a draft becomes a prompt to the session that wrote it, held while it works.
      'POST /draft': async ({ body }) => {
        const session = claudar.session(String(body.sessionId ?? ''));
        if (!session?.path) return { status: 404, json: { code: 'unknown_session' } };
        // The card's id is the session view's; a subagent's own draft is only found with the agents.
        const own = effectsView(body.sessionId).actions;
        const actions = own.some((e) => e.id === body.effectId) ? own : effectsView(body.sessionId, null, { withAgents: true }).actions;
        const effect = actions.find((e) => e.id === body.effectId);
        if (!effect) return { status: 404, json: { code: 'unknown_effect' } };
        // The page shows names: what it sends back is read against the markup the session wrote.
        const isSlack = SLACK_KINDS.has(effect.kind);
        const written = isSlack ? { ...effect, text: effect.rawText } : effect;
        const edited = isSlack && body.text != null ? slackWritable(body.text, effect.rawText, slackNames.get) : body.text;
        if (!latestDraftIdsOf(actions).includes(effect.id)) return { status: 409, json: { code: 'not_latest' } };
        // Cancelling: a Jira draft file is deleted here, a Slack draft is set aside here (the connector
        // cannot delete one, it stays in Slack), a Gmail draft is deleted by the session.
        if (body.action === 'cancel' && effect.kind !== 'gmail_draft') {
          if (LOCAL_DRAFTS[effect.kind]) {
            const file = effect.ref.file;
            if (!isDraftFileOf(effect)) return { status: 409, json: { code: 'draft_gone' } };
            rmSync(file, { force: true });
            draftTrace.record({ path: file, event: 'deleted', sessionId: body.sessionId, isAmbiguous: effect.isUnsure });
          } else if (effect.kind === 'slack_draft') cancel(effect);
          else return { status: 400, json: { code: 'bad_action' } };
          return { json: { held: null, isLocal: true, isCancelled: true } };
        }
        // A Jira or a claudar Slack or Gmail draft is a local file: Claudar rewrites it itself, no session
        // involved; a Slack draft keeps its header.
        if (LOCAL_DRAFTS[effect.kind] && body.action === 'update') {
          const file = effect.ref.file;
          if (!isDraftFileOf(effect) || !existsSync(file)) return { status: 409, json: { code: 'draft_gone' } };
          if (!String(body.text ?? '').trim()) return { status: 400, json: { code: 'empty' } };
          const head = effect.kind !== 'jira_draft' ? /^---\n[\s\S]*?\n---\n/.exec(readFileSync(file, 'utf8'))?.[0] : '';
          if (head == null) return { status: 409, json: { code: 'draft_gone' } };
          writeFileSync(file, `${head}${String(edited)}`);
          draftTrace.record({ path: file, event: 'written', content: `${head}${String(edited)}`, sessionId: body.sessionId, isAmbiguous: effect.isUnsure });
          return { json: { held: null, isLocal: true } };
        }
        if (!claudar.rows().some((r) => r.sessionId === body.sessionId && r.pane)) return { status: 409, json: { code: 'not_live' } };
        let text;
        try { text = draftPrompt(written, { action: body.action, text: edited }); } catch (e) { return { status: 400, json: { code: e.code ?? 'bad_request', message: e.message } }; }
        const key = orderKeyOf(body.sessionId, effect);
        if (body.action === 'send') {
          if (effect.isUnsure) return { status: 409, json: { code: 'unsure_session' } };
          if (isSending(body.sessionId, effect)) return { status: 409, json: { code: 'already_sending' } };
          ordered.set(key, { text: effect.rawText ?? effect.text, at: Date.now() });
        }
        const sent = await claudar.send(body.sessionId, text);
        if (sent.error) {
          if (body.action === 'send') ordered.delete(key);
          return { status: 409, json: { code: sent.error } };
        }
        return sent.held ? { status: 202, json: { held: sent.held, reason: sent.reason } } : { json: { held: null } };
      },
    },
  };
}
