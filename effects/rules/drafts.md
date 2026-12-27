## With the Effects addon, every draft starts in Claudar

From Claudar's Effects addon. A message a session prepares for someone else waits in
Claudar until the developer sends it. **Load the `claudar:effects-drafts` skill before writing one.**

A new ticket or a tracker comment waiting for the developer's word is such a message, with one
setting: when `addons.effects.jiraNewTicket` is `direct` in Claudar's profile, a new
Jira ticket is created with the connector, with no draft file. Before drafting a new Jira ticket, read
that file with the Read tool: `~/.config/claudar/profile.json`, or the one `$CLAUDAR_PROFILE` names.
Absent means `draft`. A Jira comment
is always a draft.

**A message for someone is written to a file under `~/.local/state/claudar/drafts/`** (the
`drafts/` of Claudar's state folder: `$CLAUDAR_STATE_DIR`, else `$XDG_STATE_HOME/claudar`, when
set), never sent or drafted through a connector directly. A channel id or an address is read from a search,
  never guessed.

**Nothing leaves until the developer clicks.** The card's « Envoyer » sends the session the order to
send it. That order is the explicit go-ahead; nothing else is.

**Exceptions, and only these:** Claudar is installed but not running (`systemctl --user is-active
claudar` is not `active`), or the session runs unattended (`claude -p`, `claude --bg`, a routine, a
cron), or the Effects addon is switched off (`claudar addon list` shows `effects` as `off`). Nobody
would see the card, so draft the way you would without Claudar.
