import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The addon runs on what Claudar hands it, so its tests load Claudar's own modules from a checkout.
const DIR = resolve(process.env.CLAUDAR_DIR ?? new URL('../../../claudar', import.meta.url).pathname);
if (!existsSync(join(DIR, 'server', 'main.mjs'))) throw new Error(`No Claudar checkout at ${DIR}: set CLAUDAR_DIR.`);
export const host = (path) => pathToFileURL(join(DIR, path)).href;
