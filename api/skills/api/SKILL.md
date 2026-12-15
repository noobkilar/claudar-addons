---
name: api
description: Use when about to call, test, debug or verify an HTTP endpoint or API route, local or remote, including one you just wrote or changed, and before reaching for curl, httpie or a fetch script.
---

# Trying an endpoint through Claudar

Trying an endpoint you write or change: `claudar-api`. The developer sees the call in Claudar's
« API » tab, replays it and edits it. Claudar holds the identities; the token never reaches you.

```bash
claudar-api find orders list                 # endpoints from the API's OpenAPI document
claudar-api doc GET /orders/{id}             # its parameters, body and responses
claudar-api send GET /orders/12 --as admin
claudar-api send POST /orders --as admin --body '{"item":"book"}'
```

- `--as` picks the identity; use the one that should, and the one that should not, have access.
  Without it, the API's first identity.
- No API declared in the profile: give the full localhost URL, sent without identity.
- Exit 0 for a 2xx, 1 for another status (read the body and fix the code), 2 refused or Claudar
  not running. An addon that is off is named in the message: tell the developer.
- A call to a host other than localhost waits for the developer's click in Claudar; a write to a
  production host is refused.
