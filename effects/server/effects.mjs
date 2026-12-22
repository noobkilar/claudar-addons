import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { profile, ticketSource, toolInputOf, createForges, forgeCommandOf, isTestCommand } from './core.mjs';
import { simpleCommandsOf } from './shell.mjs';
import { classifyCommand, classifyTool } from './classify.mjs';
import { groupOf, groupTitleOf, isDangerOf } from './groups.mjs';
import { ticketTargetOf, publishStepsOf } from './ticketdraft.mjs';

// What a session did outside itself, read from its transcript: every tool call with its input and
// the service's answer. Claudar never calls those services; it only reads what the session did.

const jiraLink = (key) => { const site = profile().jira?.site; return site && key ? `${site.replace(/\/+$/, '')}/browse/${key}` : null; };
const ticketRe = (flags = '') => new RegExp(`\\b${ticketSource()}`, flags);
const WRITE_VERB = /(^|_)(create|update|edit|delete|transition|send|add|post|publish|upload|share|schedule|respond|trash|label|move|merge)/i;

// The first MR a text names, else the first PR. GitLab is the unmarked forge.
export function mrRefOf(text) {
  const urls = createForges(profile()).findUrls(text);
  const found = urls.find((u) => u.forge === 'gitlab') ?? urls[0];
  if (!found) return null;
  const { forge, project, iid, host } = found;
  return { ...(forge === 'github' ? { forge } : {}), project, iid, ...(host ? { host } : {}) };
}

function resultsById(lines) {
  const results = new Map();
  for (const line of lines) {
    if (line.type !== 'user' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) if (c?.type === 'tool_result') results.set(c.tool_use_id, c);
  }
  return results;
}

const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (typeof c === 'string' ? c : c?.text ?? '')).join('\n') : '');

// MCP answers are JSON, sometimes as a JSON string inside a text block.
function jsonOf(result) {
  let value = textOf(result?.content).trim();
  for (let i = 0; i < 2 && typeof value === 'string'; i++) {
    try { value = JSON.parse(value); } catch { return typeof value === 'object' ? value : null; }
  }
  return value && typeof value === 'object' ? value : null;
}

// Names for Slack ids, from what the session's own Slack calls already returned: channel search
// lines `#name (C…)`, user lines `Name (U…)`, a profile read for a user_id, a draft's channel_info.
const SLACK_ID = /^[UCDGW][A-Z0-9]{8,}$/;
export function slackNamesOf(lines) {
  const results = resultsById(lines);
  const names = new Map();
  for (const line of lines) {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) {
      if (c?.type !== 'tool_use' || !/Slack__/.test(c.name ?? '')) continue;
      const result = results.get(c.id);
      if (!result || result.is_error) continue;
      const text = textOf(result.content);
      const json = jsonOf(result);
      const blob = [json?.results, json?.result, text].filter((x) => typeof x === 'string').join('\n').replace(/\\n/g, '\n');
      for (const m of blob.matchAll(/(#[\w.-]+|[^\n()#:|]{2,60}?) \(([UCDGW][A-Z0-9]{8,})\)/g)) names.set(m[2], m[1].replace(/^\s*(?:\d+\.|[-*])\s*/, '').trim());
      const userId = c.input?.user_id;
      const profile = /^[^\n(]+\(([^)\n]+)\)/.exec(String(json?.result ?? ''));
      if (SLACK_ID.test(userId ?? '') && profile) names.set(userId, profile[1].trim());
      const info = json?.channel_info;
      if (info?.name) {
        if (SLACK_ID.test(c.input?.channel_id ?? '')) names.set(c.input.channel_id, info.name);
        if (info.channel_id) names.set(info.channel_id, info.name);
      }
    }
  }
  return names;
}

const stateOf = (result) => (!result ? 'pending' : result.is_error ? 'failed' : 'done');
const plainText = (html) => String(html ?? '').replace(/<\/(p|div|li|h\d)>\s*/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{2,}/g, '\n').trim();
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

function slackEffect(tool, input, json, base) {
  if (tool === 'slack_send_message_draft') {
    return { ...base, kind: 'slack_draft', to: json?.channel_info?.name ?? input.channel_id, text: input.message ?? '', link: json?.channel_link ?? null, ref: { channelId: input.channel_id, draftId: json?.draft_id ?? null } };
  }
  if (tool === 'slack_send_message' || tool === 'slack_schedule_message') {
    return { ...base, kind: 'slack_message', verb: tool === 'slack_schedule_message' ? 'programmé' : 'envoyé', to: input.channel_id, text: input.message ?? '', link: json?.message_link ?? null, ref: { channelId: input.channel_id, draftId: input.draft_id ?? null } };
  }
  return null;
}

// An HTML body stays HTML: the card shows it as the recipient will read it.
const mailBodyOf = (m) => (m.htmlBody ? { text: m.htmlBody, isHtml: true } : { text: m.body ?? m.plaintextBody ?? '', isHtml: false });
const draftIdOf = (input) => input.draftId ?? input.draft_id ?? null;

function gmailEffect(tool, input, json, base) {
  const to = [...list(input.to), ...list(input.cc)].join(', ');
  const { text, isHtml } = mailBodyOf(input);
  if (tool === 'create_draft' || tool === 'update_draft') {
    return { ...base, kind: 'gmail_draft', isUpdate: tool === 'update_draft', to, title: input.subject ?? '', text, link: json?.viewUrl ?? null, ref: { draftId: json?.id ?? draftIdOf(input), isHtml } };
  }
  if (tool === 'send_message' || tool === 'reply' || tool === 'forward') return { ...base, kind: 'gmail_sent', to, title: input.subject ?? '', text, link: json?.viewUrl ?? null, ref: { draftId: draftIdOf(input), messageId: json?.id ?? null, isHtml } };
  if (tool === 'delete_draft') return { ...base, kind: 'gmail_draft', verb: 'supprimé', to: '', title: '', text: '', link: null, ref: { draftId: draftIdOf(input) } };
  return null;
}

const JIRA_ACTIONS = { createJiraIssue: 'created', editJiraIssue: 'edited', transitionJiraIssue: 'transitioned', addOrEditJiraIssueComment: 'commented', addCommentToJiraIssue: 'commented' };

function jiraAction(tool, input, json, base) {
  const what = JIRA_ACTIONS[tool];
  if (!what) return null;
  const node = json?.issues?.nodes?.[0] ?? json?.issue ?? json ?? {};
  const key = node.key ?? input.issueIdOrKey ?? input.issueKey ?? null;
  if (!key) return null;
  const detail = what === 'transitioned' ? node.fields?.status?.name ?? `transition ${input.transitionId ?? ''}`.trim() : what === 'commented' ? plainText(input.body ?? input.commentBody ?? '').replace(/\s+/g, ' ').slice(0, 140) : what === 'edited' ? Object.keys(input.fields ?? input.additional_fields ?? {}).join(', ') : null;
  const comment = what === 'commented' ? String(input.body ?? input.commentBody ?? '') : null;
  return { ...base, kind: 'jira', title: node.fields?.summary ?? input.summary ?? null, link: jiraLink(key), text: comment, ref: { key, isHtml: input.contentFormat === 'html' || /^\s*</.test(comment ?? '') }, action: { what, at: base.at, state: base.state, detail } };
}

// `git worktree add [-b <branch>] [--flags] <path> [<commit>]`: the first argument that is not an option or an option's value.
function worktreeArgPath(command) {
  const m = /\bgit worktree (?:add|remove)\s+([^;&|\n]+)/.exec(command);
  if (!m) return null;
  const words = m[1].trim().split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    if (/^-[bB]$|^--reason$/.test(words[i])) { i++; continue; }
    if (words[i].startsWith('-')) continue;
    return words[i];
  }
  return null;
}

const FAILED_ADD = /^fatal: (?:a branch named )?'([^']+)' (?:already exists|is already (?:used by worktree|checked out))|^fatal: invalid reference: (\S+)/gm;
const WORKTREE_CHANGE = /\bslots (worktree|destroy)\b|\bgit worktree (add|remove)\b/;

// git names what stopped a failed add; a name hidden in a variable only says how many failed.
function changesThatRan(changes, output) {
  const failed = [...output.matchAll(FAILED_ADD)].map((m) => m[1] ?? m[2]);
  if (!failed.length) return changes;
  const isAdd = (c) => /\bgit worktree add\b/.test(c);
  const branchOf = (c) => /\s-[bB]\s+(\S+)/.exec(c)?.[1];
  const unnamed = changes.filter((c) => isAdd(c) && !failed.some((name) => name === branchOf(c) || name === worktreeArgPath(c)));
  const isEveryFailureNamed = changes.filter(isAdd).length - unnamed.length >= failed.length;
  return changes.filter((c) => !isAdd(c) || (isEveryFailureNamed && unnamed.includes(c)));
}

// A printed path stands in for an argument only when the command does not spell it out.
function worktreePathOf(named, printed) {
  if (named && !/[$"']/.test(named)) return named;
  const literalStart = named?.split('/').pop().split(/[$"']/)[0] ?? '';
  const candidates = [...printed.matchAll(new RegExp(`\\/[\\w./-]+-${ticketSource()}[\\w-]*`, 'g'))].map((m) => m[0]);
  return candidates.find((path) => path.split('/').pop().startsWith(literalStart)) ?? named;
}

// The part of a command that runs: heredoc bodies and quoted strings are text, not commands.
export function executedPart(command) {
  return String(command ?? '')
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\2(?=\s|$)/g, '<<HEREDOC')
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

const clauses = (runs) => runs.split(/;|&&|\|\||\n|\(|\)/).map((c) => c.trim()).filter(Boolean);

const linkOf = (ref) => createForges(profile()).webLink({ ...ref, forge: ref.forge ?? 'gitlab' });

// A claudar draft file is told by the draft actions and the draft trace.
const DRAFT_PATH_OF_ANY = /\/claudar\/drafts\/(slack|gmail|jira|github|clickup)\/[^*?/]+\.md$/;

function findingAction(found, { command, describe, clause }, base) {
  const shared = { ...base, kind: found.kind, command, action: clause, family: found.family };
  if (found.kind === 'machine') return { ...shared, title: describe };
  return { ...shared, title: found.title, verb: found.verb, key: found.object, link: null, ref: { path: found.path ?? null } };
}

// What a pull request or an issue is called: its --title, else the session's description, else its number.
function forgeTitleOf({ command, description, output }, forged) {
  const flag = /(?:--title|-t)(?:\s+|=)(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/.exec(command);
  const given = flag?.[1] ?? flag?.[2] ?? flag?.[3];
  if (given) return given;
  if (description) return description;
  const number = /\/(?:pull|issues|merge_requests)\/(\d+)/.exec(output)?.[1] ?? /\b(?:pr|mr|issue)\s+[a-z]+\s+#?(\d+)\b/.exec(command)?.[1];
  const noun = forged.noun === 'issue' ? 'Issue' : forged.forge === 'github' ? 'PR' : 'MR';
  return number ? `${noun} #${number}` : noun;
}

function mrAction(forged, { command, describe, description, output }, base) {
  // Only a pull or merge request command is about the MR a URL names; an issue's text may quote one.
  const ref = forged.noun === 'pr' ? mrRefOf(output) ?? mrRefOf(command) : null;
  return { ...base, kind: 'mr', forge: forged.forge, title: forgeTitleOf({ command, description, output }, forged), command, link: ref ? linkOf(ref) : null, ref };
}

function worktreeAction(runs, { command, describe, output }, base) {
  const [action] = changesThatRan(clauses(runs).filter((c) => WORKTREE_CHANGE.test(c)), output);
  if (!action) return null;
  const path = worktreePathOf(worktreeArgPath(action), output.replace(/^fatal:.*$/gm, ''));
  return { ...base, kind: 'worktree', title: describe, command, action, ref: { path, isRemoval: /\b(destroy|remove)\b/.test(action) } };
}

// Every effect of one shell command, in the order of its parts: a pull request and a worktree change
// keep their own cards, each other part is judged on its own.
function bashEffects(input, result, base, ctx) {
  const command = String(input.command ?? '');
  const runs = executedPart(command);
  const about = { command, description: input.description, describe: input.description ?? command.split('\n')[0], output: textOf(result?.content) };
  const forged = forgeCommandOf(runs, command);
  const found = [];
  let hasMr = false;
  let hasWorktree = false;
  const shell = { ...ctx };
  for (const simple of simpleCommandsOf(command)) {
    if (forged && forgeCommandOf(simple.text, simple.text)) {
      if (!hasMr) found.push(mrAction(forged, about, base));
      hasMr = true;
    } else if (WORKTREE_CHANGE.test(simple.text)) {
      if (!hasWorktree) found.push(worktreeAction(runs, about, base));
      hasWorktree = true;
    } else {
      // A test run belongs to Tests; a file it redirects into does not.
      const judged = isTestCommand(simple.text) ? { ...simple, words: [] } : simple;
      for (const f of classifyCommand(judged, shell)) {
        if (!DRAFT_PATH_OF_ANY.test(f.path ?? '')) found.push(findingAction(f, { ...about, clause: simple.text }, base));
      }
    }
  }
  if (forged && !hasMr) found.push(mrAction(forged, about, base));
  // A background command is a task, listed in Tâches: only a recognised effect stays.
  return found.filter((e) => !(input.run_in_background && e?.kind === 'unknown')).filter(Boolean).map((e, i) => (i ? { ...e, id: `${base.id}#${i}` } : e));
}

const ARTIFACT_URL = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/;

export function htmlTitleOf(path) {
  try {
    const head = readFileSync(path, 'utf8').slice(0, 20_000);
    return /<title[^>]*>([^<]+)<\/title>/i.exec(head)?.[1].trim() || null;
  } catch {
    return null;
  }
}

// A published page: named after its <title> when the file is still on disk, linked to its URL.
function artifactEffect(input, result, base, titleOfFile) {
  if ((input.action ?? 'publish') !== 'publish' || input.asset) return null;
  const link = input.url ?? ARTIFACT_URL.exec(textOf(result?.content))?.[0] ?? null;
  const file = input.file_path ?? null;
  const title = (file && titleOfFile(file)) || input.title || (file ? file.split('/').pop() : null) || 'Artefact';
  return { ...base, kind: 'artifact', title, link, ref: { file, url: link } };
}

function otherWrite(name, input, json, base) {
  const mcp = /^mcp__(?:claude_ai_)?(.+?)__(.+)$/.exec(name);
  if (!(mcp && WRITE_VERB.test(mcp[2]))) return null;
  const link = json?.url ?? json?.link ?? json?.webUrl ?? json?.htmlLink ?? null;
  return { ...base, kind: 'other', call: { name, input: toolInputOf(input) }, title: `${mcp[1].replace(/_MCP$/, '').replace(/_/g, ' ')} › ${mcp[2]}`, text: Object.entries(input).filter(([, v]) => typeof v !== 'object').slice(0, 3).map(([k, v]) => `${k}: ${String(v).slice(0, 80)}`).join(' · '), link };
}

export const jiraDraftFile = (path) => new RegExp(`\\/claudar\\/drafts\\/jira\\/(${ticketSource()})[^/]*\\.md$`).exec(String(path ?? ''))?.[1] ?? null;

// A Jira comment the session proposes without posting: a file it wrote under drafts/jira.
function jiraDraftEffect(input, base) {
  const key = jiraDraftFile(input.file_path);
  if (!key) return null;
  return { ...base, kind: 'jira_draft', to: key, title: null, text: String(input.content ?? ''), link: jiraLink(key), ref: { key, file: input.file_path }, isPosted: false };
}

// A Slack message the session proposes without putting it in Slack: a file under drafts/slack whose
// header names the recipient. Nothing reaches Slack until the developer clicks « Envoyer ».
const SLACK_DRAFT_FILE = /\/claudar\/drafts\/slack\/[^/]+\.md$/;
const GMAIL_DRAFT_FILE = /\/claudar\/drafts\/gmail\/[^/]+\.md$/;

// A claudar draft file: a `key: value` header between two `---` lines, then the text as it will go.
function draftHeaderOf(content) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(String(content ?? ''));
  if (!m) return null;
  const head = Object.fromEntries(m[1].split('\n').map((l) => /^(\w+):\s*(.*)$/.exec(l)).filter(Boolean).map(([, k, v]) => [k, v.trim()]));
  return { head, text: m[2] };
}

export function slackDraftOf(path, content) {
  if (!SLACK_DRAFT_FILE.test(String(path ?? ''))) return null;
  const d = draftHeaderOf(content);
  if (!d || !/^[A-Z0-9]{8,}$/.test(d.head.channel ?? '')) return null;
  return { to: d.head.to || d.head.channel, channelId: d.head.channel, threadTs: /^\d+\.\d+$/.test(d.head.thread_ts ?? '') ? d.head.thread_ts : null, text: d.text };
}

const emailsOf = (v) => String(v ?? '').split(',').map((a) => a.trim()).filter((a) => /^[^\s@]+@[^\s@]+$/.test(a));

// An email the session proposes without putting it in Gmail: recipients and subject in the header.
export function gmailDraftOf(path, content) {
  if (!GMAIL_DRAFT_FILE.test(String(path ?? ''))) return null;
  const d = draftHeaderOf(content);
  const to = emailsOf(d?.head.to);
  if (!d || !to.length) return null;
  return { to, cc: emailsOf(d.head.cc), subject: d.head.subject ?? '', isHtml: d.head.format === 'html', text: d.text };
}

function gmailLocalEffect(input, base) {
  const d = gmailDraftOf(input.file_path, input.content);
  if (!d) return null;
  return { ...base, kind: 'gmail_local', to: [...d.to, ...d.cc].join(', '), title: d.subject, text: d.text, link: null, ref: { file: input.file_path, to: d.to, cc: d.cc, subject: d.subject, isHtml: d.isHtml }, isPosted: false };
}

function slackLocalEffect(input, base) {
  const d = slackDraftOf(input.file_path, input.content);
  if (!d) return null;
  return { ...base, kind: 'slack_local', to: d.to, title: null, text: d.text, link: null, ref: { file: input.file_path, channelId: d.channelId, threadTs: d.threadTs }, isPosted: false };
}

const TICKET_DRAFT_FILE = /\/claudar\/drafts\/(github|clickup|jira)\/[^/]+\.md$/;

function ticketDraftEffect(input, base) {
  const tracker = TICKET_DRAFT_FILE.exec(String(input.file_path ?? ''))?.[1];
  const d = tracker ? draftHeaderOf(input.content) : null;
  const target = d ? ticketTargetOf(tracker, d.head, d.text) : null;
  if (!target) return null;
  return { ...base, kind: 'ticket_draft', to: target.to, title: target.title, text: d.text, link: target.link, ref: { ...target.ref, file: input.file_path }, isPosted: false };
}

// A claudar draft file read as the action its write would have made, whoever wrote it.
export const localDraftEffect = (file_path, content, base) => ticketDraftEffect({ file_path, content }, base) ?? jiraDraftEffect({ file_path, content }, base) ?? slackLocalEffect({ file_path, content }, base) ?? gmailLocalEffect({ file_path, content }, base);

function toolEffects(use, result, base, ctx) {
  const input = use.input ?? {};
  return classifyTool(use.name, input, ctx)
    .filter((f) => !DRAFT_PATH_OF_ANY.test(f.path ?? ''))
    .map((f) => findingAction(f, { command: null, describe: f.title, clause: f.title }, base));
}

function effectsOfCall(use, result, titleOfFile, ctx) {
  const input = use.input ?? {};
  const base = { id: use.id, at: use.at, state: stateOf(result) };
  const json = result && !result.is_error ? jsonOf(result) : null;
  const mcp = /^mcp__(?:claude_ai_)?(.+?)__(.+)$/.exec(use.name);
  if (use.name === 'Bash') return bashEffects(input, result, base, ctx);
  // A watch is a task, listed in Tâches.
  if (use.name === 'Monitor') return [];
  if (use.name === 'Artifact') return [artifactEffect(input, result, base, titleOfFile)].filter(Boolean);
  const known = use.name === 'Write' ? localDraftEffect(input.file_path, input.content, base)
    : mcp?.[1] === 'Slack' ? slackEffect(mcp[2], input, json, base)
    : mcp?.[1] === 'Gmail' ? gmailEffect(mcp[2], input, json, base)
    : mcp?.[1] === 'Atlassian_MCP' ? jiraAction(mcp[2], input, json, base)
    : null;
  const effect = known ?? otherWrite(use.name, input, json, base);
  return effect ? [effect] : toolEffects(use, result, base, ctx);
}

// The names and ids of the subagents a session started: a message to one of them stays inside.
function subagentsIn(lines, results) {
  const names = new Set(['main']);
  for (const line of lines) {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) {
      if (c?.type !== 'tool_use' || (c.name !== 'Agent' && c.name !== 'Task')) continue;
      if (c.input?.name) names.add(c.input.name);
      const id = /agentId: ([\w-]+)/.exec(textOf(results.get(c.id)?.content))?.[1];
      if (id) names.add(id);
    }
  }
  return names;
}

// The project: where the session started, and the worktrees it added. The home folder is not one.
function rootsOf(lines) {
  const start = lines.find((l) => l.cwd)?.cwd;
  const roots = start && start !== homedir() && start !== '/' ? [start] : [];
  for (const line of lines) {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) {
      if (c?.type !== 'tool_use' || c.name !== 'Bash') continue;
      for (const simple of simpleCommandsOf(c.input?.command)) {
        const path = /^git (?:-C \S+ )?worktree add\b/.test(simple.text) ? worktreeArgPath(simple.text) : null;
        if (path && !/[$`]/.test(path)) roots.push(resolve(line.cwd ?? '/', path.replace(/^~(?=\/|$)/, homedir())));
      }
    }
  }
  return roots;
}

// A claudar draft file removed by a shell command: `rm [-f] <drafts>/<kind>/<file>.md`, heredoc bodies aside.
const DRAFT_KIND_BY_DIR = { slack: 'slack_local', gmail: 'gmail_local', jira: 'jira_draft', github: 'ticket_draft', clickup: 'ticket_draft' };
const DRAFT_FILE = /\/claudar\/drafts\/(slack|gmail|jira|github|clickup)\/[^/]+\.md$/;
const withoutHeredocBodies = (command) => String(command ?? '').replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\2(?=\s|$)/g, '<<HEREDOC');
export const expandHome = (path) => path.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());
const unquote = (word) => word.replace(/^(['"])(.*)\1$/, '$2');

// Every draft file an `rm` removes, each argument of it, with `~` expanded and a relative path read
// against the directory a `cd` earlier in the same command moved to.
export function draftDeletionsOf(command, startCwd = null) {
  const out = [];
  let cwd = startCwd;
  for (const clause of withoutHeredocBodies(command).split(/;|&&|\|\||\||\n/)) {
    const words = clause.trim().replace(/^[(\s]+/, '').split(/\s+/).filter(Boolean).map(unquote);
    while (/^\w+=/.test(words[0] ?? '')) words.shift();
    if (words[0] === 'cd' && words[1]) { const to = expandHome(words[1]); cwd = to.startsWith('/') || !cwd ? to : `${cwd.replace(/\/+$/, '')}/${to}`; continue; }
    if (words[0] !== 'rm') continue;
    for (const arg of words.slice(1).filter((w) => !w.startsWith('-'))) {
      const path = expandHome(arg);
      const file = path.startsWith('/') ? path : cwd ? `${cwd.replace(/\/+$/, '')}/${path}` : path;
      const m = DRAFT_FILE.exec(file);
      if (m) out.push({ file, kind: DRAFT_KIND_BY_DIR[m[1]], ...(DRAFT_KIND_BY_DIR[m[1]] === 'ticket_draft' && { tracker: m[1] }) });
    }
  }
  return out;
}

const JIRA_VERB = { created: 'créé', edited: 'modifié', transitioned: 'déplacé', commented: 'commenté' };
const FORGE_VERB = { create: 'créée', merge: 'fusionnée', note: 'note', comment: 'note', review: 'note', update: 'modifiée', edit: 'modifiée', close: 'fermée', reopen: 'rouverte', ready: 'prête', approve: 'approuvée', revoke: 'retirée', delete: 'supprimée', run: 'lancé', rerun: 'lancé', retry: 'lancé', cancel: 'annulé', api: 'écrit' };
const forgeVerbOf = (e) => {
  const found = forgeCommandOf(executedPart(e.command), e.command);
  const verb = FORGE_VERB[found?.verb] ?? 'modifiée';
  return found?.noun === 'issue' || found?.noun === 'release' ? `${found.noun} ${verb}` : verb;
};
// `https://<team>.slack.com/archives/C1/p1796927350439729` is the message whose ts is 1796927350.439729.
const slackTsOf = (link) => { const m = /\/p(\d{10})(\d{6})\b/.exec(String(link ?? '')); return m ? `${m[1]}.${m[2]}` : null; };

export function objectOf(e) {
  switch (e.kind) {
    case 'gmail_local': case 'slack_local': case 'jira_draft': case 'ticket_draft': return `draft:${e.ref.file}`;
    case 'gmail_draft': return `gmail-draft:${e.ref.draftId ?? e.id}`;
    case 'gmail_sent': return e.ref.draftId ? `gmail-draft:${e.ref.draftId}` : `gmail:${e.ref.messageId ?? e.id}`;
    case 'slack_draft': return `slack-draft:${e.ref.draftId ?? e.id}`;
    case 'slack_message': return e.ref.draftId ? `slack-draft:${e.ref.draftId}` : `slack:${e.ref.channelId}:${slackTsOf(e.link) ?? e.id}`;
    case 'jira': return `jira:${e.ref.key}`;
    case 'mr': return e.ref ? `mr:${e.ref.forge === 'github' ? 'github:' : ''}${e.ref.host ? `@${e.ref.host}|` : ''}${e.ref.project}!${e.ref.iid}` : `mr:${e.id}`;
    case 'worktree': return `worktree:${e.ticket?.key ?? (e.ref.path && !/[$"']/.test(e.ref.path) ? e.ref.path : e.action)}`;
    case 'artifact': return `artifact:${e.link ?? e.ref.file ?? e.id}`;
    case 'machine': return `machine:${e.action}`;
    case 'session': case 'outside': case 'project': case 'unknown': return e.key;
    default: return `other:${e.call?.name ?? 'tool'}:${e.link ?? e.id}`;
  }
}

function verbOf(e) {
  if (e.verb) return e.verb;
  switch (e.kind) {
    case 'gmail_local': case 'slack_local': case 'jira_draft': case 'ticket_draft': return 'brouillon';
    case 'gmail_draft': return e.isUpdate ? 'réécrit' : 'brouillon Gmail';
    case 'slack_draft': return 'brouillon Slack';
    case 'gmail_sent': return 'envoyé';
    case 'jira': return JIRA_VERB[e.action?.what] ?? e.action?.what;
    case 'mr': return forgeVerbOf(e);
    case 'worktree': return e.ref.isRemoval ? 'supprimé' : 'créé';
    case 'artifact': return 'publié';
    case 'machine': {
      const program = e.action.replace(/^[\s(|]+/, '').replace(/^(\w+=\S*\s+)+/, '');
      return /^(git \w+|docker compose \w+|\S+)/.exec(program)?.[1] ?? e.action;
    }
    default: return e.call?.name?.split('__').pop() || 'écrit';
  }
}

// A send belongs to a draft file only by fact: the session removed that file right after sending
// from it. The send of the draft's channel, ticket or subject closest before the rm is the one.
const sentFrom = (draft) => (s) => s.state !== 'failed' && (
  (draft.kind === 'slack_local' && s.kind === 'slack_message' && s.ref.channelId === draft.ref.channelId)
  || (draft.kind === 'gmail_local' && s.kind === 'gmail_sent' && s.title === draft.ref.subject)
  || (draft.kind === 'jira_draft' && s.kind === 'jira' && s.action?.what === 'commented' && s.ref.key === draft.ref.key));

function joinSendsToDrafts(effects) {
  const lastWrite = new Map();
  effects.forEach((e, i) => {
    if (LOCAL_DRAFT_KINDS.has(e.kind) && e.verb !== 'supprimé') lastWrite.set(e.ref.file, i);
    if (e.verb !== 'supprimé' || !lastWrite.has(e.ref?.file)) return;
    const written = effects[lastWrite.get(e.ref.file)];
    e.kind = written.kind;
    Object.assign(e.ref, { ...written.ref, ...e.ref });
    e.to ||= written.to;
    // A shell `rm` has only the call's description as title.
    e.title = written.title || e.title;
    for (let j = i - 1; j > lastWrite.get(e.ref.file); j--) {
      if (sentFrom(written)(effects[j]) && !effects[j].sentFrom) { effects[j].sentFrom = e.ref.file; effects[j].object = e.object; break; }
    }
  });
}

const LOCAL_DRAFT_KINDS = new Set(['gmail_local', 'slack_local', 'jira_draft', 'ticket_draft']);

// A draft file's life, over every source of actions together (the transcript and the draft trace):
// its first write is « brouillon », the next ones « réécrit », and a write after its deletion starts a
// new draft under the same name, a new object. Then each send joins the draft it was sent from.
// Actions oldest first; safe to run again on a list it already settled.
export function settleActions(actions) {
  const lives = new Map();
  for (const a of actions) {
    a.baseObject ??= a.object;
    a.object = a.baseObject;
    delete a.sentFrom;
    if (!LOCAL_DRAFT_KINDS.has(a.kind)) continue;
    const life = lives.get(a.ref.file) ?? { generation: 0, isOpen: false };
    lives.set(a.ref.file, life);
    if (a.verb === 'supprimé') {
      if (!life.generation) life.generation = 1;
      life.isOpen = false;
    } else {
      if (!life.isOpen) { life.generation++; life.isOpen = true; a.verb = 'brouillon'; } else a.verb = 'réécrit';
    }
    a.object = life.generation > 1 ? `draft:${a.ref.file}#${life.generation}` : `draft:${a.ref.file}`;
  }
  joinSendsToDrafts(actions);
  return actions;
}

const DRAFT_KINDS = new Set([...LOCAL_DRAFT_KINDS, 'slack_draft', 'gmail_draft']);
const SEND_KINDS = new Set(['slack_message', 'gmail_sent', 'jira']);

// The one action per still-open draft that carries « Envoyer », « Mettre à jour » and the bin: its
// latest version. A draft whose object holds a send or a deletion has none. Actions oldest first.
export function latestDraftIdsOf(actions) {
  const byObject = new Map();
  for (const a of actions) {
    if (!DRAFT_KINDS.has(a.kind) && !(SEND_KINDS.has(a.kind) && byObject.has(a.object))) continue;
    if (!byObject.has(a.object)) byObject.set(a.object, { latest: null, isClosed: false });
    const o = byObject.get(a.object);
    if (SEND_KINDS.has(a.kind) || a.verb === 'supprimé') o.isClosed = true;
    else if (a.state !== 'failed') o.latest = a.id;
  }
  return [...byObject.values()].filter((o) => !o.isClosed && o.latest).map((o) => o.latest);
}

// What changed on an object without the session: a status recorded more than a minute after any of
// its own actions on that object. `history` is { object: [{ at, value }] }.
const OWN_CHANGE_MS = 60_000;
export function observedChanges(actions, history) {
  const out = [];
  for (const [object, changes] of Object.entries(history)) {
    const own = actions.filter((a) => a.object === object).map((a) => Date.parse(a.at));
    // The first value ever recorded is where the object stood when Claudar first saw it, not a change.
    for (const c of changes.slice(1)) {
      const t = Date.parse(c.at);
      if (!own.some((a) => t >= a - 5_000 && t - a <= OWN_CHANGE_MS)) out.push({ object, at: c.at, value: c.value });
    }
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// A Slack send from a connector draft keeps the recipient name the draft had resolved.
function namesFromDrafts(effects) {
  const names = new Map();
  for (const e of effects) {
    if (e.kind === 'slack_draft' && e.ref.draftId) names.set(e.ref.draftId, e.to);
    if (e.kind === 'slack_message' && names.has(e.ref.draftId) && e.to === e.ref.channelId) e.to = names.get(e.ref.draftId);
  }
}


// Every issue a Jira tool answered with, read or write: key -> the last status seen, with when.
export function jiraStatusesOf(lines) {
  const seen = new Map();
  for (const o of jiraObservationsOf(lines)) seen.set(o.key, { name: o.name, category: o.category, at: o.at });
  return seen;
}

// Each status a Jira tool answer showed, in transcript order: the raw material of a card's history.
export function jiraObservationsOf(lines) {
  const uses = new Set();
  const seen = [];
  const walk = (node, at, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) { for (const n of node) walk(n, at, depth + 1); return; }
    const status = node.fields?.status;
    if (typeof node.key === 'string' && new RegExp(`^${ticketSource()}$`).test(node.key) && status?.name) seen.push({ key: node.key, name: status.name, category: status.statusCategory?.key ?? null, at });
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, at, depth + 1);
  };
  for (const line of lines) {
    for (const c of Array.isArray(line.message?.content) ? line.message.content : []) {
      if (c?.type === 'tool_use' && /Atlassian/.test(c.name)) uses.add(c.id);
      if (c?.type === 'tool_result' && uses.has(c.tool_use_id) && !c.is_error) walk(jsonOf(c), line.timestamp ?? null);
    }
  }
  return seen;
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);

// What the call carried, when the action has no text or command of its own to show.
function detailOf(name, input) {
  const text = name === 'SendMessage' ? input.message
    : name === 'Write' ? input.content
    : name === 'Edit' ? `- ${clip(String(input.old_string ?? ''), 300)}\n+ ${clip(String(input.new_string ?? ''), 300)}`
    : name === 'NotebookEdit' ? input.new_source
    : Object.entries(input).slice(0, 6).map(([k, v]) => `${k}: ${clip(typeof v === 'string' ? v : JSON.stringify(v), 160)}`).join('\n');
  return clip(String(text ?? '').trim(), 800) || null;
}

const HARNESS_NOTE = /^(Shell cwd was reset to |\[This command modified )/;

// Why, where and what came of it, the same for every action of one call. A connector answers JSON:
// only a command's output, or an error, says something to a reader.
function aboutCall(use, result, cwd) {
  const input = use.input ?? {};
  const isShell = use.name === 'Bash';
  const output = isShell || result?.is_error ? textOf(result?.content).split('\n').map((l) => l.trimEnd()).filter((l) => l && !HARNESS_NOTE.test(l)).slice(-3).join('\n') : '';
  // A connector's `description` argument is content it sends, not the session's reason.
  return { why: use.name.startsWith('mcp__') ? null : input.description ?? null, folder: isShell && cwd ? cwd.replace(homedir(), '~') : null, output: clip(output, 400) || null, detail: isShell ? null : detailOf(use.name, input) };
}

export function effectsOf(lines, { titleOfFile = htmlTitleOf, knownNames = null } = {}) {
  const results = resultsById(lines);
  const effects = [];
  const roots = rootsOf(lines);
  const subagents = subagentsIn(lines, results);
  const isSubagent = (to) => subagents.has(to);
  for (const line of lines) {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) {
      if (c?.type !== 'tool_use') continue;
      const at = line.timestamp ?? null;
      const result = results.get(c.id);
      const about = aboutCall(c, result, line.cwd);
      effects.push(...effectsOfCall({ ...c, at }, result, titleOfFile, { cwd: line.cwd ?? '/', roots, isSubagent }).map((e) => ({ ...about, ...e })));
      if (c.name === 'Bash') {
        draftDeletionsOf(c.input?.command).forEach((d, i) => effects.push({ id: `${c.id}:rm:${i}`, at, state: stateOf(result), kind: d.kind, verb: 'supprimé', title: c.input?.description ?? null, text: '', link: null, ref: { file: d.file, ...(d.tracker && { tracker: d.tracker }) } }));
      }
    }
  }
  fillSentDrafts(effects, gmailDraftsOf(lines, results));
  namesFromDrafts(effects);
  const slackNames = slackNamesOf(lines);
  knownNames?.learn(slackNames);
  const nameOf = (id) => slackNames.get(id) ?? knownNames?.get(id) ?? null;
  for (const e of effects) {
    if (!['slack_message', 'slack_draft', 'slack_local'].includes(e.kind) || !e.ref?.channelId) continue;
    e.toId = e.ref.channelId;
    if (SLACK_ID.test(e.to ?? '') && nameOf(e.to)) e.to = nameOf(e.to);
  }
  const statuses = jiraStatusesOf(lines);
  for (const e of effects) {
    if ((e.kind === 'jira' || e.kind === 'jira_draft') && statuses.has(e.ref.key)) e.status = statuses.get(e.ref.key);
    if (e.kind === 'worktree') {
      const key = ticketRe().exec(`${e.action ?? ''} ${e.ref?.path ?? ''} ${e.command ?? ''}`)?.[0] ?? null;
      e.ticket = key ? { key, link: jiraLink(key), status: statuses.get(key) ?? null } : null;
    }
    e.verb = verbOf(e);
    e.object = objectOf(e);
    e.group = groupOf(e);
    e.isDanger = isDangerOf(e);
    e.category = groupTitleOf(e.group);
  }
  return settleActions(effects);
}

// Every Gmail draft the session wrote or read, by id: send_message with a draftId carries nothing else.
function gmailDraftsOf(lines, results) {
  const drafts = new Map();
  for (const line of lines) {
    if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
    for (const c of line.message.content) {
      const tool = /^mcp__.*Gmail__(\w+)$/.exec(c?.type === 'tool_use' ? c.name ?? '' : '')?.[1];
      if (!tool) continue;
      const result = results.get(c.id);
      if (!result || result.is_error) continue;
      const json = jsonOf(result);
      const input = c.input ?? {};
      if (tool === 'create_draft' || tool === 'update_draft') {
        const id = json?.id ?? draftIdOf(input);
        if (!id) continue;
        const known = drafts.get(id);
        const to = [...list(input.to), ...list(input.cc)];
        const hasBody = input.htmlBody != null || input.body != null;
        drafts.set(id, { to: to.length ? to : known?.to ?? [], subject: input.subject ?? known?.subject, ...(hasBody || !known ? mailBodyOf(input) : { text: known.text, isHtml: known.isHtml }) });
        continue;
      }
      for (const d of [...list(json?.drafts), json?.draft, json]) {
        if (!d?.id || (d.subject == null && d.htmlBody == null && d.body == null && d.plaintextBody == null)) continue;
        drafts.set(d.id, { to: [...list(d.toRecipients ?? d.to), ...list(d.ccRecipients ?? d.cc)], subject: d.subject, ...mailBodyOf(d) });
      }
    }
  }
  return drafts;
}

function fillSentDrafts(effects, drafts) {
  for (const e of effects) {
    const d = e.kind === 'gmail_sent' ? drafts.get(e.ref?.draftId) : null;
    if (!d) continue;
    if (!e.to) e.to = d.to.join(', ');
    if (!e.title) e.title = d.subject ?? '';
    if (!e.text) Object.assign(e, { text: d.text }, { ref: { ...e.ref, isHtml: d.isHtml } });
  }
}

const fenced = (text) => `\`\`\`text\n${text}\n\`\`\``;

// What Claudar sends the session that wrote a draft, when the developer clicks on it. The session acts
// through its own connector: Claudar holds no Slack or Gmail token.
export function draftPrompt(effect, { action, text }) {
  if (!DRAFT_KINDS.has(effect?.kind)) throw Object.assign(new Error('not a draft'), { code: 'not_a_draft' });
  if (!['send', 'update', 'cancel'].includes(action)) throw Object.assign(new Error(`unknown action ${action}`), { code: 'bad_action' });
  if (action === 'cancel') {
    // Only Gmail can delete a draft through the session; Slack's connector cannot, a Jira draft is a file.
    if (effect.kind !== 'gmail_draft') throw Object.assign(new Error('this draft is cancelled by Claudar itself'), { code: 'bad_action' });
    return `The developer clicked this in Claudar: it is their explicit order. Call delete_draft on ${effect.ref.draftId}, the Gmail draft to ${effect.to}, subject « ${effect.title} ». Do not send anything. Confirm in one line.`;
  }
  const body = String(text ?? '');
  if (!body.trim()) throw Object.assign(new Error('empty text'), { code: 'empty' });
  if (action === 'update' && body === (effect.text ?? '')) throw Object.assign(new Error('unchanged text'), { code: 'unchanged' });
  const order = 'The developer clicked this in Claudar: it is their explicit order. Use exactly the text below, character for character, then confirm in one line.';
  if (effect.kind === 'ticket_draft') {
    if (action !== 'send') throw Object.assign(new Error('a ticket draft is updated by Claudar itself'), { code: 'bad_action' });
    return `${order}\n\n${publishStepsOf(effect.ref, body, fenced)}`;
  }
  if (effect.kind === 'jira_draft') {
    if (action !== 'send') throw Object.assign(new Error('a Jira draft is updated by Claudar itself'), { code: 'bad_action' });
    // A typed `@Name` notifies nobody in Jira: a name in the text becomes a mention node.
    const how = /(^|\s)@\p{L}/u.test(body)
      ? 'with contentFormat: html, the text as written but each @Name as a mention node, <span data-type="mention" data-user-id="<accountId>">@Name</span>, the account id from lookupJiraAccountId (through executeRead). A name with no single Atlassian account: do not post, say which one'
      : '(plain text, French as written)';
    return `${order}\n\nPost this comment on ${effect.ref.key} with addOrEditJiraIssueComment (or addCommentToJiraIssue, whichever the connector has) ${how}, then delete the draft file: rm '${effect.ref.file}'\n\n${fenced(body)}`;
  }
  if (effect.kind === 'gmail_local') {
    if (action !== 'send') throw Object.assign(new Error('a claudar Gmail draft is updated by Claudar itself'), { code: 'bad_action' });
    const r = effect.ref;
    return `${order}\n\nSend this email with send_message: to: ${r.to.join(', ')}${r.cc.length ? `; cc: ${r.cc.join(', ')}` : ''}; subject: « ${r.subject} »; the text below as ${r.isHtml ? 'htmlBody' : 'body'}. Then delete the draft file: rm '${r.file}'\n\n${fenced(body)}`;
  }
  if (effect.kind === 'slack_local') {
    if (action !== 'send') throw Object.assign(new Error('a claudar Slack draft is updated by Claudar itself'), { code: 'bad_action' });
    const where = `channel_id${effect.ref.threadTs ? ' and thread_ts' : ''} as written in the header of the draft file, read before deleting it`;
    return `${order}\n\nSend this Slack message to ${effect.to} with slack_send_message (${where}), then delete the draft file: rm '${effect.ref.file}'\n\n${fenced(body)}`;
  }
  if (effect.kind === 'slack_draft') {
    const who = `${effect.to} (channel_id ${effect.ref.channelId})`;
    return action === 'send'
      ? `${order}\n\nSend this Slack message to ${who} with slack_send_message. It replaces the draft ${effect.ref.draftId ?? ''} you wrote earlier, which the developer can delete in Slack.\n\n${fenced(body)}`
      : `${order}\n\nWrite a new Slack draft to ${who} with slack_send_message_draft. Do not send it. The connector cannot replace a draft: the earlier one (${effect.ref.draftId ?? 'no id'}) stays in Slack, say so in your confirmation.\n\n${fenced(body)}`;
  }
  const what = `the Gmail draft ${effect.ref.draftId} to ${effect.to}, subject « ${effect.title} »`;
  const asBody = effect.ref?.isHtml ? 'this text as htmlBody' : 'this body';
  return action === 'send'
    ? `${order}\n\nSend ${what}: send_message with the same recipients and subject and ${asBody}, then delete_draft on ${effect.ref.draftId}.\n\n${fenced(body)}`
    : `${order}\n\nCall update_draft on ${effect.ref.draftId}, ${what.replace(/^the Gmail draft \S+ /, 'the draft ')}: same recipients and subject, ${asBody}. Do not send it.\n\n${fenced(body)}`;
}


// `…/slots/ABC-1/spa` reads ABC-1/spa, `…/slots/worktrees/api-ABC-1-x` its folder, elsewhere the folder.
export function worktreeName(path) {
  const parts = String(path ?? '').split('/').filter(Boolean);
  const at = parts.lastIndexOf('slots');
  if (at >= 0) return parts.slice(at + 1).filter((p) => p !== 'worktrees').join('/') || parts.at(-1);
  return parts.at(-1) ?? '';
}

// Each worktree effect gets the worktrees it made as they stand now, and its ticket's slot.
export function attachWorktreeState(effects, rows) {
  const all = rows.flatMap((r) => r.worktrees.map((w) => ({ ...w, row: r })));
  for (const e of effects) {
    if (e.kind !== 'worktree') continue;
    const path = e.ref?.path && !/[$"']/.test(e.ref.path) ? e.ref.path : null;
    const ticket = ticketRe().exec(`${e.action ?? ''} ${path ?? ''} ${e.command ?? ''}`)?.[0] ?? null;
    const repo = /\bslots worktree\s+(\S+)/.exec(e.action ?? '')?.[1] ?? null;
    let found = path ? all.filter((w) => w.path === path || w.path.endsWith(`/${path.split('/').filter(Boolean).pop()}`)) : [];
    if (!found.length && !path && ticket) found = all.filter((w) => w.row.ticket === ticket && (!repo || w.repo === repo));
    const row = found[0]?.row ?? (ticket ? rows.find((r) => r.ticket === ticket) : null) ?? null;
    e.worktrees = found.length
      ? found.map((w) => ({ name: worktreeName(w.path), repo: w.repo, branch: w.branch, path: w.path, isPresent: true, isPrunable: Boolean(w.isPrunable) }))
      : path ? [{ name: worktreeName(path), repo: null, branch: null, path, isPresent: false, isPrunable: false }]
        : ticket && repo ? [{ name: `${ticket}/${repo}`, repo, branch: null, path: null, isPresent: false, isPrunable: false }] : [];
    e.slot = row?.slot ? { index: row.slot.index, ports: row.slot.ports ?? {}, running: row.slot.containers?.running ?? 0, total: row.slot.containers?.total ?? 0 } : null;
  }
  return effects;
}

// The worktrees of one ticket are one card (else those of the same paths): every command kept as a
// step, newest first, every worktree listed once. Effects arrive newest first.
export function mergeWorktreeCards(effects) {
  const byKey = new Map();
  const out = [];
  for (const e of effects) {
    if (e.kind !== 'worktree') { out.push(e); continue; }
    const key = e.ticket?.key ?? (e.worktrees?.length ? e.worktrees.map((w) => w.path ?? w.name).sort().join('|') : `action:${e.action}`);
    const step = { at: e.at, title: e.title, action: e.action, state: e.state, count: e.count ?? 1 };
    const card = byKey.get(key);
    if (!card) { const fresh = { ...e, worktrees: [...(e.worktrees ?? [])], steps: [step] }; byKey.set(key, fresh); out.push(fresh); continue; }
    card.steps.push(step);
    for (const w of e.worktrees ?? []) if (!card.worktrees.some((x) => (x.path ?? x.name) === (w.path ?? w.name))) card.worktrees.push(w);
    card.slot ??= e.slot;
    if (String(e.at) > String(card.at)) card.at = e.at;
  }
  for (const card of byKey.values()) card.steps.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return out;
}
