// Checks every content type against its JSON Schema (Ajv, loaded once from jsDelivr with a pinned hash) plus the hub's own keywords.
import { content } from './content.js';

const AJV_URL = 'https://cdn.jsdelivr.net/npm/ajv-dist@8.17.1/dist/ajv2020.bundle.min.js';
const AJV_SRI = 'sha384-LFssL3QZjtqK30Pvs0MkU4/69O17xpTbJ+m4kMJehif8aOx4GBC+Jw0CMBsi2rES';

let ajvPromise = null;
const compiled = new Map();

/** Loads Ajv once; the x- keywords are the hub's own, so they are declared rather than rejected. */
function loadAjv() {
  if (!ajvPromise) ajvPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = AJV_URL;
    s.integrity = AJV_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () => {
      const ajv = new window.ajv2020({ allErrors: true, strict: false });
      for (const k of ['x-unique', 'x-match', 'x-diff', 'x-catalog', 'x-ref', 'x-index-of']) ajv.addKeyword(k);
      resolve(ajv);
    };
    s.onerror = () => { ajvPromise = null; reject(new Error('Could not load the validator from jsDelivr.')); };
    document.head.append(s);
  });
  return ajvPromise;
}

/** Readable location of a JSON pointer: array entries by their name, fields by name. */
function where(title, data, pointer) {
  const parts = [title];
  let node = data;
  for (const raw of pointer.split('/').slice(1)) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    node = node == null ? undefined : node[key];
    if (/^\d+$/.test(key)) {
      const n = node && typeof node === 'object' ? (node.name || node.label || node.phase || node.stat || node.id || node.pattern || node.bundle || node.constellation) : null;
      parts.push(n || `#${Number(key) + 1}`);
    } else if (!['items', 'game', 'constellations', 'stars', 'lines', 'patterns', 'pieces', 'bundles', 'entries', 'pools'].includes(key)) parts.push(key);
  }
  return parts.join(' › ');
}

/** Schema message in plain words. */
function say(e) {
  if (e.keyword === 'enum') return `must be one of ${e.params.allowedValues.map(v => JSON.stringify(v)).join(', ')}`;
  if (e.keyword === 'additionalProperties') return `has an unknown field "${e.params.additionalProperty}"`;
  if (e.keyword === 'required') return `is missing "${e.params.missingProperty}"`;
  if (e.keyword === 'pattern' && /color/i.test(e.instancePath)) return 'must be a color like #ff9a3c';
  if (e.keyword === 'pattern' && /\/id$/.test(e.instancePath)) return 'must be lower-case words joined by dashes, like "spare-hull"';
  return e.message;
}

/** The hub's own checks: duplicate ids (x-unique), star indexes past the star list (x-index-of), ids that must exist
 * in a top-level list of the same file (x-ref: "patterns") or in a catalog (x-catalog: "wave_pieces#pieces", or
 * "star_catalog#id" when the catalog is itself a list). An empty string means "none" and passes. */
function hubChecks(title, data, schema, out, catalogs = {}) {
  const ids = (list, key = 'id') => new Set((Array.isArray(list) ? list : []).map(x => (x && typeof x === 'object' ? x[key] : x)));
  const refSets = new Map();
  const allowed = (kind, spec) => {
    if (refSets.has(kind + spec)) return refSets.get(kind + spec);
    let set = null;
    if (kind === 'x-ref') set = ids(data[spec]);
    else {
      const [name, field] = spec.split('#');
      const cat = catalogs[name];
      if (cat) set = Array.isArray(cat) ? ids(cat, field) : ids(cat[field]);
    }
    refSets.set(kind + spec, set);
    return set;
  };
  const resolve = n => { for (let i = 0; n && n.$ref && i < 8; i++) n = n.$ref.slice(2).split('/').reduce((o, k) => o && o[k], schema); return n || {}; };
  const walk = (value, node, pointer, parent) => {
    node = resolve(node);
    if (Array.isArray(value)) {
      const key = node['x-unique'];
      if (key) {
        const seen = new Map();
        value.forEach((x, i) => {
          const id = x && x[key];
          if (seen.has(id)) out.push(`${where(title, data, `${pointer}/${i}`)}: ${key} "${id}" is used twice`);
          else seen.set(id, i);
        });
      }
      value.forEach((x, i) => walk(x, node.items, `${pointer}/${i}`, value));
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        const child = resolve((node.properties || {})[k]);
        const list = child['x-index-of'] || ((node.properties || {})[k] || {})['x-index-of'];
        if (list && Number.isInteger(v)) {
          const scope = value[list] || findUp(data, pointer, list);
          if (Array.isArray(scope) && (v < 0 || v >= scope.length)) out.push(`${where(title, data, `${pointer}/${k}`)}: points at ${list} #${v + 1}, but there are only ${scope.length}`);
        }
        for (const kind of ['x-ref', 'x-catalog']) {
          const spec = child[kind] || ((node.properties || {})[k] || {})[kind];
          const set = spec && typeof v === 'string' && v !== '' ? allowed(kind, spec) : null;
          if (set && !set.has(v)) out.push(`${where(title, data, `${pointer}/${k}`)}: "${v}" is not ${kind === 'x-ref' ? `one of the ${spec}` : `in ${spec.split('#')[0]}`}`);
        }
        walk(v, (node.properties || {})[k], `${pointer}/${k}`, value);
      }
    }
  };
  walk(data, schema, '', null);
}

/** Nearest array named `list` on the path from the root to a pointer (e.g. a line's constellation's stars). */
function findUp(data, pointer, list) {
  let node = data, found = null;
  for (const raw of pointer.split('/').slice(1)) {
    if (node && typeof node === 'object' && Array.isArray(node[list])) found = node[list];
    node = node == null ? undefined : node[raw];
  }
  return found;
}

/** All problems across loaded types: [{ id, text }]. Empty means saving is allowed. */
export async function validateAll() {
  const ajv = await loadAjv();
  const out = [];
  for (const [id, t] of content.types) {
    const title = t.entry.title;
    if (!t.schema) { out.push({ id, text: `${title}: schema ${t.entry.schema} is missing` }); continue; }
    if (!compiled.has(t.entry.schema)) {
      if (t.schema.$id) ajv.removeSchema(t.schema.$id); // Ajv keeps schemas by $id; a reloaded branch brings the same ids again
      compiled.set(t.entry.schema, ajv.compile(t.schema));
    }
    const check = compiled.get(t.entry.schema);
    if (!check(t.data)) for (const e of check.errors.slice(0, 100)) out.push({ id, text: `${where(title, t.data, e.instancePath)} ${say(e)}` });
    const extra = [];
    hubChecks(title, t.data, t.schema, extra, t.catalogs);
    out.push(...extra.map(text => ({ id, text })));
  }
  return out;
}

/** Forget compiled schemas (after loading another branch, whose schemas may differ). */
export function resetValidation() { compiled.clear(); }
