## With the Effects addon, every draft starts in Claudar

From Claudar's Effects addon. A message a session prepares for someone else waits in
Claudar until the developer sends it. **Load the `claudar:effects-drafts` skill before writing one.**

A new ticket or a tracker comment waiting for the developer's word is such a message.

**A message for someone is written to a file under `~/.local/state/claudar/drafts/`**, never sent
or drafted through a connector directly. A channel id or an address is read from a search,
  never guessed.

**Nothing leaves until the developer clicks.** The card's « Envoyer » sends the session the order to
send it. That order is the explicit go-ahead; nothing else is.

**Exceptions, and only these:** Claudar is installed but not running (`systemctl --user is-active
claudar` is not `active`), or the session runs unattended (`claude -p`, `claude --bg`, a routine, a
cron), or the Effects addon is switched off (`claudar addon list` shows `effects` as `off`). Nobody
would see the card, so draft the way you would without Claudar.
