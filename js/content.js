// Loads Content/ from one branch of the game repo and tracks edits against what was loaded.
import { config } from './config.js';
import { hub } from './bus.js';
import { gh, repoPath, GitHubError } from './github.js';

const MANIFEST = 'hub.json';
/** Binary files editors may add or replace (card art, enemy models): folder, extensions, size cap. */
const ASSET_RULES = [
  { prefix: '_art/items/', ext: /\.(png|jpg)$/, max: 1024 * 1024 },
  { prefix: '_art/enemies/', ext: /\.glb$/, max: 5 * 1024 * 1024 }
];

/** Base64 of an ArrayBuffer (the git blobs API takes binary files this way). */
function toBase64(bytes) {
  const u = new Uint8Array(bytes); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
const FORMAT = 'hamster-content-hub';

/** Repo path of a file under Content/. */
const full = path => `${config.contentRoot}/${path}`;

/** Indent of a JSON text (the files keep their own style: items.json uses 2 spaces, route_plan.json 1). */
function indentOf(text) {
  const m = /\n( +|\t)"/.exec(text);
  return m ? m[1] : '  ';
}

/** Text a value is saved as, in the original file's style: same indent, final newline only if it had one. */
function serialize(value, t) { return JSON.stringify(value, null, t.indent) + (t.newline ? '\n' : ''); }

/** Parses JSON, naming the file on failure. */
function parse(text, path) {
  try { return JSON.parse(text); }
  catch (e) { throw new GitHubError(0, `${path} is not valid JSON: ${e.message}`); }
}

export const content = {
  /** Branch currently loaded. */
  branch: null,
  /** Commit sha the branch pointed at when loaded; saves check it to catch conflicts. */
  headSha: null,
  /** The parsed hub.json. */
  manifest: null,
  /** id -> { entry, data, original, indent, schema, catalogs } */
  types: new Map(),
  /** Binary files (models) already fetched for this branch, by Content/ path. */
  art: new Map(),
  /** Binary files added or replaced since the last save, by Content/ path: ArrayBuffer. */
  uploads: new Map(),

  /** Why an editor may not write this binary file, or '' when it may. */
  assetProblem(path, bytes) {
    const rule = ASSET_RULES.find(r => typeof path === 'string' && path.startsWith(r.prefix) && !path.includes('..') && r.ext.test(path));
    if (!rule) return `${path}: editors may only add .png/.jpg under _art/items/ or .glb under _art/enemies/`;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) return `${path}: empty file`;
    if (bytes.byteLength > rule.max) return `${path}: ${(bytes.byteLength / 1048576).toFixed(1)} MB is over the ${rule.max / 1048576} MB limit`;
    return '';
  },

  /** Adds or replaces a binary file under Content/ (saved with the next draft save). Returns a problem or ''. */
  putAsset(path, bytes) {
    const problem = this.assetProblem(path, bytes);
    if (problem) return problem;
    this.uploads.set(path, bytes);
    this.art.set(path, Promise.resolve(bytes));
    hub.emit('content:edited', { id: 'art', data: null });
    return '';
  },

  /** Loads the manifest and every type's data, schema and catalogs from a branch. */
  async load(branch) {
    const ref = await gh.get(repoPath(`/git/ref/heads/${encodeURIComponent(branch)}`));
    const sha = ref.object.sha;
    const manifestText = await gh.readFile(full(MANIFEST), sha);
    if (manifestText == null) throw new GitHubError(404, `No ${full(MANIFEST)} on ${branch}.`);
    const manifest = parse(manifestText, MANIFEST);
    if (manifest.format !== FORMAT || !Array.isArray(manifest.types)) throw new GitHubError(0, `${full(MANIFEST)} is not a content hub manifest.`);

    const cache = new Map();
    const readJson = async path => {
      if (!cache.has(path)) cache.set(path, gh.readFile(full(path), sha).then(t => (t == null ? null : parse(t, path))));
      return cache.get(path);
    };

    const loaded = new Map();
    await Promise.all(manifest.types.map(async entry => {
      const original = await gh.readFile(full(entry.path), sha);
      if (original == null) throw new GitHubError(404, `${full(entry.path)} is missing on ${branch}.`);
      const [schema, ...catalogs] = await Promise.all([readJson(entry.schema), ...(entry.catalogs || []).map(readJson)]);
      const named = {};
      (entry.catalogs || []).forEach((path, i) => { named[path.split('/').pop().replace(/\.json$/, '')] = catalogs[i]; });
      loaded.set(entry.id, { entry, data: parse(original, entry.path), original: original.replace(/\r\n/g, '\n'), indent: indentOf(original), newline: /\n$/.test(original), schema, catalogs: named });
    }));
    const types = new Map(manifest.types.map(e => [e.id, loaded.get(e.id)])); // keep hub.json order

    this.branch = branch;
    this.headSha = sha;
    this.manifest = manifest;
    this.types = types;
    this.art = new Map();
    this.uploads = new Map();
    hub.emit('branch:changed', branch);
    for (const [id, t] of types) hub.emit('content:loaded', { id, data: t.data });
    return this;
  },

  /** The loaded entry for a type id. */
  get(id) { return this.types.get(id); },

  /** Replaces a type's data after an edit and tells the page. */
  set(id, data) {
    const t = this.types.get(id);
    if (!t) return;
    t.data = data;
    hub.emit('content:edited', { id, data });
  },

  /** Files whose data differs from what was loaded: [{ id, path, text, before }]. */
  dirty() {
    const out = [];
    for (const [id, t] of this.types) {
      const text = serialize(t.data, t);
      if (text !== t.original) out.push({ id, path: full(t.entry.path), text, before: t.original });
    }
    for (const [path, bytes] of this.uploads) out.push({ id: 'art', path: full(path), binary: true, base64: toBase64(bytes), size: bytes.byteLength, asset: path });
    return out;
  },

  /** After a save: the saved text becomes the new baseline. */
  markSaved(sha) {
    this.headSha = sha;
    for (const t of this.types.values()) t.original = serialize(t.data, t);
    this.uploads.clear();
  },

  /** Bytes of a binary file under Content/ (e.g. _art/ship.glb), fetched once per branch. */
  async binary(path) {
    if (this.uploads.has(path)) return this.uploads.get(path);
    if (!this.art.has(path)) this.art.set(path, gh.readBinary(full(path), this.headSha));
    return this.art.get(path);
  }
};
