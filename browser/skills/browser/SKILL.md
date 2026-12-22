---
name: browser
description: Use after creating or changing something visual, such as a page, a component in a page, a layout change or a Storybook story, to show it without being asked, or when the developer asks to be shown a screen.
---

# Showing a page in Claudar's « Navigateur »

Do not wait to be asked, and do not ask the developer to start anything:

1. Find the app's dev command and its port (the `package.json` scripts, the repo's `CLAUDE.md` or
   README).
2. Nothing listens on that port (`ss -ltn`): start the command in the background. Something does:
   use it, never restart it.
3. Once it answers, run `claudar-open` with the full `http://localhost:<port>/<path>` and a note
   saying where to look.

```bash
claudar-open http://localhost:5173/orders --note "the new filter, top right"
claudar-open story:components-button--primary --title "Button primary"
```

The full URL needs no setup. A bare path resolves against the dev server of the checkout you work
in, when Claudar knows it (a slot, or `browser.base` in the profile, which stays optional). Then
carry on: the command does not wait for anyone to look.

Exit 0 shown, 2 refused or Claudar not running: say so, there is no fallback.
