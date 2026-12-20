// Writes js/version.js with a short hash of everything under editors/. The hub appends it to each editor frame's
// address (?v=<hash>), so an updated editor page is fetched fresh instead of from the browser cache (Pages caches 10 min).
// Run before committing a change under editors/:  node tools/stamp.mjs
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const files = [];
(function walk(dir) { for (const n of readdirSync(dir).sort()) { const p = join(dir, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(join(root, 'editors'));
const h = createHash('sha1');
for (const f of files) h.update(f.slice(root.length).replace(/\\/g, '/')).update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
const stamp = h.digest('hex').slice(0, 10);
writeFileSync(join(root, 'js/version.js'), `// Written by tools/stamp.mjs: a hash of editors/, appended to editor frame addresses so updates skip the cache.\nexport const EDITORS_VERSION = '${stamp}';\n`);
console.log('editors version', stamp);
