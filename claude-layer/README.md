# claude-layer

Says whether the selected session is behind on the Claude layer it works with, and which sessions
opened before that layer changed.

Install it from Claudar: « Réglages › Addons », « Couche Claude ».

## With no setup: git

For each followed session, the repository holding its folder:

- **The layer** is `CLAUDE.md`, `AGENTS.md`, `.mcp.json` and `.claude/`. Its build is the number of commits that
  touched them.
- **Behind** counts the commits of the remote's default branch missing here. Files that are the same on both sides
  are never a lag. No remote or a shallow clone: unknown.
- **It is as fresh as your last fetch.** The panel gives its date; « Vérifier » fetches every followed project.
  Nothing else is ever run in a project: the command that catches up is shown, to copy.
- **A session opened before a change** is found on the content of the files, in the project and in `~/.claude`
  (`CLAUDE.md`, `rules`, `skills`, `agents`, `hooks`, `commands`). Files written again with the same content do not count.

## A layer installed by a script: your team's command

Set « Commande de ton équipe » in the addon's settings. The command is cut into words and run with no shell. It gets one
JSON document on its input:

```json
{ "version": 1, "isRefresh": false, "sessions": [{ "id": "…", "cwd": "/work/web", "startedAt": "2026-01-10T08:00:00.000Z" }] }
```

`startedAt` is `null` when it is not known. `isRefresh` is true when the person clicked « Vérifier »: fetch
before answering. It answers one JSON document, alone, on its output:

```json
{
  "version": 1,
  "layers": {
    "web": {
      "label": "Web",
      "installed": { "build": "8", "at": "2026-01-02T17:10:31Z" },
      "latest": { "build": "10" },
      "behind": 2
    }
  },
  "sessions": {
    "<id>": {
      "layers": ["web"],
      "staleLayers": ["web"],
      "update": { "cwd": "/work/tools", "command": ["bash", "setup.sh"], "script": "setup.sh" }
    }
  },
  "covers": ["~/.claude"],
  "notices": ["setup is late"]
}
```

| Field | |
|---|---|
| `installed`, `latest`, `behind` | `null` when it cannot be known: the panel says so, the footer says nothing |
| `behind` with `installed` at `null` | a minimum: part of the layer could not be measured, shown as « au moins » |
| `staleLayers` | the layers that changed since this session opened |
| `update` | what « Mettre à jour » runs, on a click; `null` for no button. `script`, optional, is shown by « Voir le script », relative to `cwd` |
| `covers` | optional: folders git no longer judges, because your layers speak for them |
| `notices` | optional: pieces of the terminal notices your layers already say, hidden from the page |

It has 60 seconds, and is asked at most every 20. When it fails or answers something else, the panel says why and
git goes on.

## Needs

A Claudar whose addons have `sessionLine`, `outdatedSessions` and `createRun`. On an older one, only the panel shows.
