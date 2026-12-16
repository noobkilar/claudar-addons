// One line per habit that costs, each with the number that proves it; nothing when all is fine.
export function usageAdvice({ contextPercent, contextTokens, days, hitRatio, ttl, biggest = [] }, formatTokens) {
  const k = formatTokens;
  const advice = [];
  if (contextPercent >= 50) advice.push(`Le contexte est à ${Math.round(contextPercent)} % : chaque message relit ${k(contextTokens)} tokens. Pour la prochaine tâche, /compact ou une nouvelle session coûte bien moins.`);
  if (days >= 2) advice.push(`Cette session dure depuis ${days} jours : chaque matin elle relit tout l'historique de la veille. Une session par ticket, et /clear entre deux sujets.`);
  const top = biggest.find((b) => b.cause?.kind === 'tool' && b.tokens >= 15_000);
  const source = top ? (top.cause.label ? `${top.cause.name} (${top.cause.label})` : top.cause.name) : '';
  if (top) advice.push(`Le plus gros ajout vient de ${source} : ${k(top.tokens)} d'un coup. Filtre la sortie (tail, grep, --quiet) ou confie-le à un sous-agent, qui ne rapporte que sa conclusion.`);
  if (hitRatio != null && hitRatio < 0.8) advice.push(`Seulement ${Math.round(hitRatio * 100)} % relu depuis le cache : une pause de plus de ${ttl === '1h' ? '1 h' : '5 min'} fait tout réécrire, au prix fort. « Garder au chaud » ou reprendre plus vite.`);
  return advice;
}
