// What Claudar reads of ccusage and of the worktrees, handed to this panel's page module.
export function activate(claudar) {
  const { ccusage } = claudar;
  return {
    routes: {
      'GET /ccusage': async () => ({ json: ccusage.state() }),
      'POST /ccusage/refresh': async () => ({ json: (await ccusage.refresh({ force: true })) ?? ccusage.state() }),
      'GET /worktrees': async ({ url }) => ({ json: await claudar.worktrees({ force: url.searchParams.get('force') === '1' }) }),
    },
  };
}
