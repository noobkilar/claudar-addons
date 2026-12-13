// What the developer typed: not tool results, injected context or subagents.
const isPrompt = (line) => line.type === 'user' && !line.isMeta && !line.isSidechain && typeof line.message?.content === 'string' && !line.message.content.startsWith('<');

export function activate(claudar) {
  return {
    routes: {
      'GET /count': async ({ url }) => ({ json: { count: claudar.transcriptLines(url.searchParams.get('sessionId') ?? '').filter(isPrompt).length } }),
    },
  };
}
