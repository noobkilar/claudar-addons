# Claudar Official

The official catalog of Claudar's marketplace (« Réglages › Addons », « Settings › Addons » in English): built into Claudar, and the only catalog that bears this name. Claudar carries no addon of its own to choose from: what you add comes from here or from a catalog you add yourself.

A catalog is a git repository with a `marketplace.json` at its root. Each entry has an `id`, a `name`,
a `description`, and either `path` (a folder of the catalog repository) or `source` (the https or ssh
address of another git repository). The addon's own folder holds `addon.json` and its modules.

Anyone can keep their own catalog: its address is added in the same section.

An addon is not sandboxed: it runs with the rights of the person who installs it. Read it first.

## Addons here

| Addon | What it does |
|---|---|
| [`chatmode`](chatmode) | the voice conversation with your herdr sessions: a mic button in the top bar with its panel (mute, speed, answers, last exchanges). Needs the `chatmode` program running, which is not part of this repository; its state folder, speech folder and socket name are settings. Uses the page header slot `topControl` |
| [`effects`](effects) | what the session did outside itself, one card each: drafts (Jira, Slack, mail), tickets, pull and merge requests, worktrees, what changed on the machine. A card can be approved, hidden or moved, which changes what the panel shows, never what a session may do. Only while it is on, sessions get the rule and the `effects-drafts` skill that leave a message for someone else waiting in its card. The `jiraNewTicket` setting (`direct`) lets a session create a new Jira ticket itself; comments stay drafts. Reads the forges through Claudar's own helpers, and a ticket's status as the session last saw it; ships its English dictionary (`web/i18n.en.json`) |
| [`usage`](usage) | ccusage's figures for all sessions (the day, the 5 h block, the week, the month, cost per day) and the worktrees and slots with what Claude cost on each, at API prices. Reads ccusage and the worktrees through Claudar; ships its English dictionary |
| [`api`](api) | the API client: `claudar-api send/find/doc` (the CLI comes through the manifest `bin`) sends a call with the profile's identities, holds one beyond localhost for the developer's click, refuses a production write; the panel lists the calls, the response, the request and the OpenAPI doc, and « Modifier et rejouer » sends one again. Keeps its calls in its own folder; ships its rule, its `api` skill and its English dictionary |
| [`browser`](browser) | the Navigateur: the pages a session shows with `claudar-open` (the CLI comes through the manifest `bin`), newest first, the picked one in a frame with its address bar, « Ouvrir dans Chrome » for a page that refuses framing; with Auto on, the tab comes forward while the session works. Keeps its history in its own folder; ships its rule, its `browser` skill and its English dictionary |
| [`automations`](automations) | rules « when a session ends a turn, blocks, matches a reply or closes, then notify, prompt it or start a new Claude », with hourly caps; uses the lifecycle `hooks` (rows, ownTurn, closeCheck, closed, closeCancelled, cleared) and keeps its rules in its own folder; ships its English dictionary |
| [`plan`](plan) | the superpowers plan or spec the selected session follows, live: its tasks, where the SDD execution ledger says it is, its tickets (through `spec-tracker`, optional) and Claude's own task list; reads the transcript through Claudar's `createLineCache`; ships its English dictionary |
| [`flows`](flows) | each skill's runs over 24 h to 90 days: median duration and tokens, share with errors or corrections, and every run of a skill in a reader. Indexes the transcripts in a worker (a SQLite file in its own folder); reads Claudar's transcript helpers from the folder the addon context names; ships its English dictionary |
| [`storybook`](storybook) | a card for each story the session wrote, whose component it wrote, or that it named (`story:<id>`); a click opens the running Storybook on it. It reads `index.json` of a Storybook on this machine (`addons.storybook.url` in the profile, default `http://localhost:6006`) and gives the sessions a rule and a `storybook` skill |
| [`rules`](rules) | the rules loaded in the session, grouped by repo, global layer or plugin: how each one reached the context (start, resume, compaction, a file read), how many times, and its text in a reader. Reads the session view through `claudar.view()` and the file through `claudar.rule()`; ships its English dictionary |
| [`skills`](skills) | the skills the session and its subagents called, one card each: where each is defined, which repos called it, and by whom. Reads the session view through `claudar.view()`; ships its English dictionary |
| [`stats`](stats) | what the session cost: tokens weighted like the limit, its share of the 5 h and weekly limits, per day, what grew the context most (with the detail of each growth), and the context breakdown from `/context`. Reads `claudar.view()` and `claudar.limits()`, sends `/context` through `claudar.prompt()`; ships its English dictionary |
| [`advice`](advice) | how to make the session cost less: one line per costly habit (context, days, a big tool output, a cold cache), each with its number. Reads `claudar.view()` and `claudar.limits()`; ships its English dictionary |
| [`connectors`](connectors) | the MCP connectors active in the session, those that failed and the sign-in-only ones folded away. Reads `claudar.controls()` and redraws on its `controls` event; ships its English dictionary |
| [`claude-layer`](claude-layer) | whether the session is behind on its project's Claude layer (`CLAUDE.md`, `AGENTS.md`, `.mcp.json`, `.claude/`), and which sessions opened before a layer they load changed. Reads git, with no setup; a team whose layer is installed by a script gives a command that describes it ([format](claude-layer/README.md)). Fills the session footer (`sessionLine`), answers `outdatedSessions` and runs the team's update through `claudar.createRun`; ships its English dictionary |

`node --test` at the root runs the addons' tests. Some load Claudar's own modules from a checkout: `CLAUDAR_DIR` (default `../claudar`).

## Licence

MIT, see [LICENSE](LICENSE).
