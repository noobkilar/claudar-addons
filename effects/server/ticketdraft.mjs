// A ticket or a comment the session proposes without posting: a file under drafts/<tracker> whose
// header names where it goes. A new ticket takes its title from the first « # » line of the text.

const REPO = /^[\w.-]+\/[\w.-]+$/;
const ID = /^[\w-]+$/;
const PROJECT = /^[A-Z][A-Z0-9_]+$/;
const TITLE_LINE = /^\s*#[ \t]+(.+)\n?/;

export const ticketTitleOf = (text) => TITLE_LINE.exec(String(text ?? ''))?.[1].trim() ?? null;

const EMPTY_REF = { repo: null, issue: null, pr: null, task: null, taskId: null, list: null, listId: null, project: null, type: null };

function githubTargetOf({ repo, issue, pr }) {
  if (!REPO.test(repo ?? '') || [issue, pr].some((n) => n != null && !/^\d+$/.test(n))) return null;
  const number = Number(issue ?? pr) || null;
  return {
    to: number ? `${repo}#${number}` : repo,
    link: number ? `https://github.com/${repo}/${issue ? 'issues' : 'pull'}/${number}` : null,
    ref: { isNew: !number, repo, issue: issue ? number : null, pr: pr ? number : null },
  };
}

function clickupTargetOf({ task, task_id: taskId, list, list_id: listId }) {
  if (task && ID.test(taskId ?? '')) return { to: task, link: null, ref: { isNew: false, task, taskId } };
  if (!list || taskId) return null;
  return { to: list, link: null, ref: { isNew: true, list, listId: ID.test(listId ?? '') ? listId : null } };
}

function jiraTargetOf({ project, type }) {
  if (!PROJECT.test(project ?? '')) return null;
  return { to: project, link: null, ref: { isNew: true, project, type: /^[\p{L} -]+$/u.test(type ?? '') ? type : 'Task' } };
}

const TARGET_OF = { github: githubTargetOf, clickup: clickupTargetOf, jira: jiraTargetOf };

export function ticketTargetOf(tracker, head, text) {
  const target = TARGET_OF[tracker]?.(head);
  if (!target) return null;
  const title = target.ref.isNew ? ticketTitleOf(text) ?? 'Ticket sans titre' : `Commentaire sur ${target.to}`;
  return { to: target.to, title, link: target.link, ref: { tracker, ...EMPTY_REF, ...target.ref } };
}

function newTicketOf(body) {
  const title = ticketTitleOf(body);
  if (!title) throw Object.assign(new Error('a new ticket starts with its « # Title » line'), { code: 'no_title' });
  return { title, description: body.replace(TITLE_LINE, '').replace(/^\n+/, '') };
}

const STEPS = {
  github({ isNew, repo, issue, pr }, body, fenced) {
    const how = 'passing the text on stdin with a quoted heredoc';
    if (!isNew) return `Post this comment with: gh ${issue ? `issue comment ${issue}` : `pr comment ${pr}`} --repo ${repo} --body-file - (${how}).\n\n${fenced(body)}`;
    const { title, description } = newTicketOf(body);
    return `Create this GitHub issue with: gh issue create --repo ${repo} --title <the title, single-quoted> --body-file - (${how}).\nTitle: « ${title} »\n\n${fenced(description)}`;
  },
  clickup({ isNew, task, taskId, list, listId }, body, fenced) {
    if (!isNew) return `With the ClickUp connector, post this comment on the task « ${task} » (task id ${taskId}).\n\n${fenced(body)}`;
    const { title, description } = newTicketOf(body);
    return `With the ClickUp connector, create a task in the list « ${list} »${listId ? ` (list id ${listId})` : ''}.\nName: « ${title} »\nDescription:\n\n${fenced(description)}`;
  },
  jira({ project, type }, body, fenced) {
    const { title, description } = newTicketOf(body);
    return `Create this Jira ticket with createJiraIssue: project ${project}, issue type ${type}.\nSummary: « ${title} »\nDescription:\n\n${fenced(description)}`;
  },
};

export function publishStepsOf(ref, body, fenced) {
  return `${STEPS[ref.tracker](ref, body, fenced)}\n\nOnly once it is posted, delete the draft file: rm '${ref.file}'. If posting fails, keep the file and say why.`;
}
