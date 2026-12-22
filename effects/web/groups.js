// Where an effect lands, in two levels. The server files each action in one group, the page draws
// the same table.
const top = (key, title, groups) => ({ key, title, groups: groups.map(([id, name]) => ({ id, title: name })) });

export const TOPS = [
  top('seen', 'Vu par d’autres', [['seen/drafts', 'Brouillons'], ['seen/messages', 'Messages envoyés'], ['seen/tickets', 'Tickets'], ['seen/code', 'Code partagé'], ['seen/published', 'Publications']]),
  top('machine', 'Sur la machine', [['machine/installs', 'Installations'], ['machine/processes', 'Services et processus'], ['machine/settings', 'Réglages'], ['machine/files', 'Fichiers hors projet'],
    ['machine/network', 'Réseau'], ['machine/browser', 'Navigateur'], ['machine/cache', 'Caches'], ['machine/other', 'Autre sur le poste']]),
  top('sessions', 'Entre sessions', [['sessions/messages', 'Messages aux sessions'], ['sessions/started', 'Sessions lancées'], ['sessions/scheduled', 'Tâches planifiées']]),
  top('project', 'Dans le projet', [['project/files', 'Fichiers du projet'], ['project/commits', 'Commits'], ['project/worktrees', 'Worktrees']]),
  top('scripts', 'Scripts', [['scripts', 'Scripts lancés']]),
  top('review', 'À vérifier', [['review', 'À vérifier']]),
  top('approved', 'Approuvées', [['approved', 'Approuvées']]),
];

export const GROUPS = TOPS.flatMap((t) => t.groups.map((g) => ({ ...g, top: t.key })));
export const GROUP_IDS = GROUPS.map((g) => g.id);
export const groupTitleOf = (id) => GROUPS.find((g) => g.id === id)?.title ?? '';
