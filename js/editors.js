// Editors run in sandboxed iframes (scripts only, no shared origin), so third-party code they load can never read the sign-in token.
// Protocol: the editor posts <editor>:ready; the hub answers <editor>:init with the data; the editor posts <editor>:changed after edits.
// Editors never talk to each other: the hub sends each one the other types' live data (<editor>:context) and switches
// between them on request (hub:open -> <editor>:focus).
import { content } from './content.js';
import { hub } from './bus.js';
import { EDITORS_VERSION } from './version.js';

/** Editor pages by the "editor" name in hub.json. */
const PAGES = { forge: 'editors/forge/index.html', planner: 'editors/planner/index.html', waves: 'editors/waves/index.html', enemies: 'editors/enemies/index.html' };

/** Open editor frames for the loaded branch, by type id. */
const frames = new Map();

/** Focus requests for frames that are still loading, by type id; sent right after their init. */
const pendingFocus = new Map();

/** Every other loaded type's live data (unsaved edits included), by type id: what an editor may read but not edit. */
function contextFor(id) {
  const out = {};
  for (const [key, t] of content.types) if (key !== id) out[key] = t.data;
  return out;
}

/** Sends the other types' live data to every open editor except the changed type's own. */
function broadcastContext(changedId) {
  for (const [id, f] of frames) if (id !== changedId) f.contentWindow?.postMessage({ type: `${content.get(id).entry.editor}:context`, context: contextFor(id) }, '*');
}

/** True when this type has an editor page. */
export const hasEditor = id => !!PAGES[content.get(id)?.entry.editor];

/** Shows the type's editor in the host, creating its frame once per branch; other frames are hidden but keep their state (undo). */
export function showEditor(id, host) {
  for (const [key, f] of frames) f.hidden = key !== id;
  if (frames.has(id)) return frames.get(id);
  const t = content.get(id);
  const frame = document.createElement('iframe');
  frame.className = 'editorframe';
  frame.title = `${t.entry.title} editor`;
  frame.setAttribute('sandbox', 'allow-scripts allow-popups');
  frame.src = PAGES[t.entry.editor] + '?v=' + EDITORS_VERSION;   // new address whenever an editor changes (tools/stamp.mjs)
  frames.set(id, frame);
  host.append(frame);
  return frame;
}

/** Hides every editor frame (when a non-editor view is shown). */
export function hideEditors() { for (const f of frames.values()) f.hidden = true; }

/** Drops every frame (after loading another branch). */
export function clearEditors() { for (const f of frames.values()) f.remove(); frames.clear(); pendingFocus.clear(); }

/** Sends a type's data, catalogs and models to its editor. */
async function sendInit(id, frame, onError) {
  const t = content.get(id);
  const art = {};
  for (const [key, path] of Object.entries(t.entry.art || {})) {
    try { art[key] = await content.binary(path); } catch (e) { onError(`${path}: ${e.message}`); }
  }
  const catalogs = t.catalogs;
  frame.contentWindow.postMessage({
    type: `${t.entry.editor}:init`,
    data: t.data,
    items: t.data.items,
    catalogs,
    catalog: Object.values(catalogs)[0] || null,
    context: contextFor(id),
    ...art
  }, '*'); // the sandboxed frame has an opaque origin, so '*' is the only target; it only receives this branch's content
}

/** Tells every open editor a save landed (<editor>:saved), e.g. so the Wave Editor can sparkle new patterns. */
export function notifySaved(sha) {
  for (const [id, f] of frames) f.contentWindow?.postMessage({ type: `${content.get(id).entry.editor}:saved`, sha }, '*');
}

/** Posts a focus request to a type's editor ({ pool } for waves, { constellation } for routes). */
function sendFocus(id, focus) {
  frames.get(id)?.contentWindow?.postMessage({ type: `${content.get(id).entry.editor}:focus`, focus }, '*');
}

/** Routes messages from editor frames: ready -> init, changed -> content.set, hub:open -> onOpen(type) and a focus. Call once. */
export function listenToEditors(onError, onOpen) {
  hub.on('content:edited', ({ id }) => broadcastContext(id));
  hub.on('content:loaded', ({ id }) => broadcastContext(id));
  window.addEventListener('message', ev => {
    let id = null;
    for (const [key, f] of frames) if (f.contentWindow === ev.source) id = key;
    if (!id || !ev.data || typeof ev.data.type !== 'string') return;
    const editor = content.get(id).entry.editor;
    if (ev.data.type === `${editor}:ready`) {
      sendInit(id, frames.get(id), onError).then(() => {
        if (!pendingFocus.has(id)) return;
        sendFocus(id, pendingFocus.get(id));
        pendingFocus.delete(id);
      });
    }
    else if (ev.data.type === 'hub:open' && content.get(ev.data.target) && onOpen) {
      const target = ev.data.target, loading = !frames.has(target);
      if (loading) pendingFocus.set(target, ev.data.focus || null);
      onOpen(target);
      if (!loading) sendFocus(target, ev.data.focus || null);
    }
    else if (ev.data.type === `${editor}:changed` && ev.data.data) content.set(id, ev.data.data);
    else if (ev.data.type === 'hub:asset-put') {
      // An editor adds or replaces a binary file (card art, a model); the answer says whether the hub took it.
      const problem = content.putAsset(ev.data.path, ev.data.bytes);
      if (problem) onError(problem);
      ev.source.postMessage({ type: `${editor}:asset-put`, path: ev.data.path, ok: !problem, problem }, '*');
    }
    else if (ev.data.type === 'hub:asset-get' && typeof ev.data.path === 'string' && ev.data.path.startsWith('_art/') && !ev.data.path.includes('..')) {
      // An editor asks for a binary file under Content/_art/ (unsaved uploads first); null when it doesn't exist.
      const source = ev.source;
      content.binary(ev.data.path).then(bytes => source.postMessage({ type: `${editor}:asset`, path: ev.data.path, bytes }, '*'),
        () => source.postMessage({ type: `${editor}:asset`, path: ev.data.path, bytes: null }, '*'));
    }
  });
}
