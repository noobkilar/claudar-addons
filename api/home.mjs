import { homedir } from 'node:os';

export const expandHome = (path) => (typeof path === 'string' ? path.replace(/^~(?=\/|$)/, homedir()) : path);
