// What Claudar hands the page module, under the names the other modules use.
export let el, toast, skeleton, relativeTime, slackMrkdwn, slackAppLink, markdown, webProfile, createForges, signOf, FORGE_WORDS, uiLocale, readerShell, recallUi, rememberUi, explainCall, translateAll, setBadge, isOn, currentViewId, api, ui;

export function use(claudar) {
  ({ el, toast, skeleton, relativeTime, slackMrkdwn, slackAppLink, markdown, setBadge, isOn, ui } = claudar);
  ({ createForges, signOf, FORGE_WORDS } = claudar.forge ?? {});
  ({ profile: webProfile, uiLocale, reader: readerShell, recall: recallUi, remember: rememberUi, explain: explainCall } = claudar);
  translateAll = claudar.translateAll;
  currentViewId = () => claudar.viewId?.() ?? null;
  const query = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  api = {
    effects: (sessionId, agentId) => claudar.api.get(`/effects?${query({ sessionId, agentId })}`),
    effectDraft: (body) => claudar.api.post('/draft', body),
    addRule: (body) => claudar.api.post('/rule', body),
    removeRule: (body) => claudar.api.post('/rule/remove', body),
    configure: (body) => claudar.api.post('/config', body),
    publish: () => claudar.api.post('/publish', {}),
    effectsLive: (sessionId, object) => claudar.api.get(`/live?${query({ sessionId, object })}`),
    repoHooks: (sessionId) => claudar.api.get(`/repo-hooks?${query({ sessionId })}`),
    repoHookFile: (sessionId, path) => claudar.api.get(`/repo-hooks/file?${query({ sessionId, path })}`),
  };
}
