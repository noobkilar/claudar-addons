## With Claudar running, try your endpoints through it

From Claudar's API addon. The developer watches what a session does in Claudar's « API »
tab, replays it and edits it.

**Calling an endpoint: load the `claudar:api` skill first**, never a hand-built `curl` with a token
you fetched yourself. A call that waits for the developer's click or is refused stays that way. Do not work around either.

**Exceptions.** Claudar not running (exit 2 « not running »): say so, there is no fallback. An
unattended session (`claude -p`, `--bg`, a routine) does not call it.
