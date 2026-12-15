// What the developer typed: not tool results, injected context or subagents.
const isPrompt = (line) => line.type === 'user' && !line.isMeta && !line.isSidechain && typeof line.message?.content === 'string' && !line.message.content.startsWith('<');

export function activate(claudar) {
  return {
    routes: {
      'GET /count': async ({ url }) => {
        const prompts = claudar.transcriptLines(url.searchParams.get('sessionId') ?? '').filter(isPrompt).map((line) => line.message.content.slice(0, 80));
        return { json: { count: prompts.length, prompts: prompts.reverse() } };
      },
    },
  };
}
