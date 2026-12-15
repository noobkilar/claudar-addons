# Claudar addons

The default catalog of Claudar's marketplace (Settings, "Marketplace").

A catalog is a git repository with a `marketplace.json` at its root. Each entry has an `id`, a `name`,
a `description`, and either `path` (a folder of the catalog repository) or `source` (the https or ssh
address of another git repository). The addon's own folder holds `addon.json` and its modules.

Anyone can keep their own catalog: its address is added in the same Settings section.

An addon is not sandboxed: it runs with the rights of the person who installs it. Read it first.

## Addons here

| Addon | What it does |
|---|---|
| [`storybook`](storybook) | a card for each story the session wrote, whose component it wrote, or that it named (`story:<id>`); a click opens the running Storybook on it. It reads `index.json` of a Storybook on this machine (`addons.storybook.url` in the profile, default `http://localhost:6006`) and gives the sessions a rule and a `storybook` skill |

`node --test` at the root runs the addons' tests.
