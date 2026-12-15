// Claudar's own transcript helpers, from the modules that hold them.
export async function depsFrom(load) {
  const [{ isPingLine }, { entriesOf }, { skillUsesOf }, { weightedTokens }] = await Promise.all([load('pings.mjs'), load('conversation.mjs'), load('skills.mjs'), load('usage.mjs')]);
  return { isPingLine, entriesOf, skillUsesOf, weightedTokens };
}
