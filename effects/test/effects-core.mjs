import { host } from './host.mjs';
// The effects modules run on what Claudar hands them: the tests hand them the same.
import { use } from '../server/core.mjs';
const { profile, ticketSource } = await import(host('server/profile.mjs'));
const { toolInputOf } = await import(host('server/conversation.mjs'));
const { createForges, forgeCommandOf } = await import(host('web/forge.js'));
const { createForgeState } = await import(host('server/forgestate.mjs'));
const { isTestCommand } = await import(host('server/testruns.mjs'));
const { liveRefOf } = await import(host('server/forgerefs.mjs'));
const { Tail, subagentsOf } = await import(host('server/transcripts.mjs'));
const { transcriptFacts } = await import(host('server/recent.mjs'));
const { createLineCache } = await import(host('server/linecache.mjs'));

export const core = { profile, ticketSource, toolInputOf, createForges, forgeCommandOf, liveRefOf, Tail, subagentsOf, transcriptFacts, createForgeState, isTestCommand, createLineCache };
use(core);

import { use as usePage } from '../web/core.js';
const { FORGE_WORDS } = await import(host('web/forge.js'));
usePage({ forge: { FORGE_WORDS } });
