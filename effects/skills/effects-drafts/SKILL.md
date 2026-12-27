---
name: effects-drafts
description: Use when preparing something for the developer to send or post, such as a Slack message, an email, a new Jira, GitHub or ClickUp ticket or a comment on one, or when asked to write to somebody, or a draft card asks for it to be sent.
---

# A draft that waits in Claudar

A draft goes in Claudar and not in the chat tool: a chat draft put in the chat tool often cannot be taken back,
and some tools have no drafts at all. What a draft should carry is in Claudar's `practices/rules/workflow-drafts.md`,
if you adopted it.

One folder per kind:

| Kind | File | Header |
|---|---|---|
| Slack | `drafts/slack/<short-subject>.md` | `to`, `channel`, `thread_ts` when it answers in a thread |
| Email | `drafts/gmail/<short-subject>.md` | `to`, `cc` (comma-separated addresses), `subject`, `format: html` for an HTML body |
| GitHub | `drafts/github/<short-subject>.md` | `repo: owner/name`, then `issue: 12` or `pr: 12` for a comment, neither for a new issue |
| ClickUp | `drafts/clickup/<short-subject>.md` | comment: `task:` (its name) and `task_id:`; new task: `list:` and, when known, `list_id:` |
| Jira, new ticket | `drafts/jira/<short-subject>.md` | `project: ABC`, `type:` when it is not a Task |
| Jira, comment | `drafts/jira/<ticket key>-<short-subject>.md` | none |

The folders are under Claudar's state folder: `$CLAUDAR_STATE_DIR`, else `$XDG_STATE_HOME/claudar`
when that variable is set, else `~/.local/state/claudar/`.

A new Jira ticket depends on `addons.effects.jiraNewTicket` in Claudar's profile. Before writing its
file, read `~/.config/claudar/profile.json` (or the file `$CLAUDAR_PROFILE` names) with the Read tool. With `direct`,
write no draft: create the ticket with the connector once the developer has asked for it, after the
project's own checks (duplicate search, component, assignee), and give its link. Absent or `draft`,
it is a draft like the rest. A Jira comment is a draft whatever the setting.

Write the file with the Write tool and its full path: Claudar links a draft to its session by the
path in the tool call. A file no call names (written by a script) is only guessed to belong to the
session working at that moment: with several working, its card offers no « Envoyer ».

```
---
to: Ada Lovelace
channel: U0123ABCDEF
thread_ts: 1733760000.123456
---
update since this morning: the fix ships Thursday
```

```
---
to: release@example.com
cc: lead@example.com
subject: Release starting
format: html
---
<p>Hello,</p>
```

- A Slack `to` is the full name of the person or the channel (`Ada Lovelace`, `#release`), never an
  id: it is what the card shows.
- A Slack `channel` is the id the message goes to (a person's user id for a DM), read from a search,
  never guessed. An address in `to` or `cc` is read, not guessed. Without `channel`, or without a
  `to` address, Claudar does not show the file as a draft.
- After the header comes the text exactly as it will go, nothing else.

## Writing a ticket or a comment

A new ticket starts with a `# Title` line: without it, Claudar refuses to publish. The title says
the symptom or the outcome, not the fix (`Export times out above 10 000 rows`). Then, in Markdown,
only the parts that have something to say:

```
---
repo: acme/app
---
# Export times out above 10 000 rows

Where it stands and why it matters, two or three sentences.

## Steps to reproduce
1. …

## Expected
…

## Done when
- [ ] …
```

A comment leads with what the reader has to know or do, then the facts that support it, each
checked in this session or marked as not checked. Write in the language the ticket already uses; a new one, in the language of the tracker's other tickets.
Never post a ticket or a comment with `gh` or a connector while its draft waits.

Then say in one line that the draft is in Claudar's Effets, under Communication. A new version is
written over the same file: the card shows the last write.

The card's « Envoyer » sends the session the order to
send it (in the thread when there is one; with the header's recipients and subject) and to delete
the file. On a ticket or a comment the button is « Publier » and the order is to post it.
