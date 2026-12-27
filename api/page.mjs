// Tells a click in Claudar's page from a session's own request. It raises the bar and is not a
// boundary: whoever reads the state directory can forge the headers and the cookie.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function createPageCheck({ claudarDir, dataDir }) {
  // Claudar hands an addon no access object; its data folder is <state>/addons/<id>.
  const stateDir = join(dataDir, '..', '..');
  let access = null;
  async function loadAccess() {
    const { createAccess } = await import(pathToFileURL(join(claudarDir, 'server', 'access.mjs')).href);
    return createAccess({ stateDir, secret: readFileSync(join(stateDir, 'secret'), 'utf8').trim() });
  }
  return async function isFromPage(req) {
    // Node's fetch sends Sec-Fetch-Mode: cors too, but no Sec-Fetch-Site.
    if (req.headers['sec-fetch-mode'] !== 'cors' || req.headers['sec-fetch-site'] !== 'same-origin') return false;
    // Claudar then serves the page without the access cookie.
    if (process.env.CLAUDAR_OPEN_PAGE === '1') return true;
    access ??= loadAccess();
    return (await access).hasCookie(req.headers.cookie);
  };
}
