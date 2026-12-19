// Readable change lines between two versions of a content file, labelled with the schema's titles.

const MAX_LINES = 300;

/** Follows a local $ref ("#/$defs/Item") inside the root schema. */
function resolve(node, root) {
  let n = node || {};
  for (let i = 0; n.$ref && i < 8; i++) n = n.$ref.replace(/^#\//, '').split('/').reduce((o, k) => (o ? o[k] : undefined), root) || {};
  return n;
}

/** Short display of a value. */
function show(v) {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (typeof v === 'string') return v.length > 48 ? `"${v.slice(0, 45)}…"` : `"${v}"`;
  if (Array.isArray(v)) return v.every(x => typeof x !== 'object') ? `[${v.join(', ')}]` : `${v.length} entries`;
  if (typeof v === 'object') return '{…}';
  return String(v);
}

/** Name of one array entry: its name, label, phase or id, else its position. */
function entryName(e, i) {
  if (e && typeof e === 'object') return e.name || e.label || e.phase || e.stat || e.id || `#${i + 1}`;
  return `#${i + 1}`;
}

const isPrimitiveArray = a => Array.isArray(a) && a.every(x => x === null || typeof x !== 'object');

/**
 * Lines describing how `after` differs from `before`. `title` prefixes every line (e.g. the content type).
 * Arrays whose schema has x-unique (or the softer x-match) are matched by that key: added / removed / changed, and with x-match
 * the entries left unmatched on both sides are paired in order, so a rename reads as a change. Other arrays go by position.
 * An object marked x-diff: "brief" reports one line instead of every field.
 */
export function diff(before, after, schema, title) {
  const lines = [];
  const add = text => { if (lines.length < MAX_LINES) lines.push(text); else lines.overflow = (lines.overflow || 0) + 1; };

  function walk(a, b, node, path) {
    node = resolve(node, schema);
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    const where = path.join(' › ');
    if (node['x-diff'] === 'brief') { add(`${where}: changed`); return; }

    if (isPrimitiveArray(a) && isPrimitiveArray(b)) {
      const added = b.filter(x => !a.includes(x)), removed = a.filter(x => !b.includes(x));
      if (added.length || removed.length) add(`${where}: ${[...added.map(x => '+' + x), ...removed.map(x => '−' + x)].join(', ')}`);
      else add(`${where}: reordered`);
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const itemSchema = node.items || {};
      const key = node['x-unique'] || node['x-match'];
      const inner = path.length > 1 ? path.slice(0, -1) : path; // entries are named directly under the parent, without the list's title
      const at = inner.join(' › ');
      const kind = resolve(itemSchema, schema).title ? resolve(itemSchema, schema).title.toLowerCase() + ' ' : ''; // "added phase Tutorial"
      if (key) {
        const soft = !node['x-unique'];
        const keyOf = x => (x && typeof x === 'object' ? x[key] : undefined);
        const before = new Map(), after = new Map();
        for (const x of a) if (keyOf(x) !== undefined && !before.has(keyOf(x))) before.set(keyOf(x), x);
        for (const x of b) if (keyOf(x) !== undefined && !after.has(keyOf(x))) after.set(keyOf(x), x);
        let added = b.filter(x => before.get(keyOf(x)) === undefined || after.get(keyOf(x)) !== x);
        let removed = a.filter(x => after.get(keyOf(x)) === undefined || before.get(keyOf(x)) !== x);
        if (soft) { // pair what is left in order: a renamed entry is a change, not a remove plus an add
          const n = Math.min(added.length, removed.length);
          for (let i = 0; i < n; i++) walk(removed[i], added[i], itemSchema, [...inner, entryName(added[i])]);
          added = added.slice(n); removed = removed.slice(n);
        }
        for (const x of added) add(`${at}: added ${kind}${entryName(x)}`);
        for (const x of removed) add(`${at}: removed ${kind}${entryName(x)}`);
        for (const [k, x] of after) if (before.has(k)) walk(before.get(k), x, itemSchema, [...inner, entryName(x)]);
        const order = xs => xs.map(keyOf).filter(k => before.has(k) && after.has(k)).join('\u0000');
        if (order(a) !== order(b)) add(`${at}: reordered`);
        return;
      }
      const n = Math.max(a.length, b.length);
      for (let i = 0; i < n; i++) {
        if (i >= a.length) add(`${at}: added ${kind}${entryName(b[i], i)}`);
        else if (i >= b.length) add(`${at}: removed ${kind}${entryName(a[i], i)}`);
        else walk(a[i], b[i], itemSchema, [...inner, entryName(b[i], i)]);
      }
      return;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const props = node.properties || {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const child = resolve(props[k], schema);
        walk(a[k], b[k], props[k], [...path, child.title || props[k]?.title || k]);
      }
      return;
    }
    add(`${where}: ${show(a)} → ${show(b)}`);
  }

  walk(before, after, schema || {}, [title]);
  if (lines.overflow) lines.push(`…and ${lines.overflow} more changes`);
  return lines;
}
