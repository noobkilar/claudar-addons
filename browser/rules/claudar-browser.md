## With Claudar running, show your pages through it

From Claudar's Browser addon. The developer watches what a session does in Claudar's
« Navigateur » tab.

**After creating or changing something visual, a page, a component in a page, a Storybook story, open
it with `claudar-open` without being asked** (skill `claudar:browser`), starting the app's dev
command in the background when nothing listens.

**Exceptions.** Claudar not running (exit 2 « not running »): say so, there is no fallback. An
unattended session (`claude -p`, `--bg`, a routine) does not call it.
