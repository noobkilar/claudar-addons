---
name: storybook
description: Use when creating or changing a UI component in a repository that has a Storybook, or when the developer asks to see a component.
---

# Stories the developer can play with

Claudar's « Storybook » tab shows a card for each story whose file, or imported component, this
session wrote. A click opens the running Storybook on that story, controls included.

1. Write or update the component's story next to the existing ones, following their conventions.
2. Give the props a developer would vary as `args`, with `argTypes` for closed choices, so that the
   controls are useful.
3. Import the component by a relative path: an import through an alias is not followed to the card.
4. Check Storybook answers (`curl -s http://localhost:6006/index.json`, or the address the developer
   gave). Nothing listening: start the repository's Storybook script in the background.
5. Name the story as `story:<id>`, the id being the one of `index.json`
   (`components-button--primary`).
