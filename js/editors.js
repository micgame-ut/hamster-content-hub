// Editors run in sandboxed iframes (scripts only, no shared origin), so third-party code they load can never read the sign-in token.
// Protocol: the editor posts <editor>:ready; the hub answers <editor>:init with the data; the editor posts <editor>:changed after edits.
import { content } from './content.js';
import { EDITORS_VERSION } from './version.js';

/** Editor pages by the "editor" name in hub.json. */
const PAGES = { forge: 'editors/forge/index.html', planner: 'editors/planner/index.html', waves: 'editors/waves/index.html' };

/** Open editor frames for the loaded branch, by type id. */
const frames = new Map();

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
export function clearEditors() { for (const f of frames.values()) f.remove(); frames.clear(); }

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
    ...art
  }, '*'); // the sandboxed frame has an opaque origin, so '*' is the only target; it only receives this branch's content
}

/** Tells every open editor a save landed (<editor>:saved), e.g. so the Wave Editor can sparkle new patterns. */
export function notifySaved(sha) {
  for (const [id, f] of frames) f.contentWindow?.postMessage({ type: `${content.get(id).entry.editor}:saved`, sha }, '*');
}

/** Routes messages from editor frames: ready -> init, changed -> content.set. Call once. */
export function listenToEditors(onError) {
  window.addEventListener('message', ev => {
    let id = null;
    for (const [key, f] of frames) if (f.contentWindow === ev.source) id = key;
    if (!id || !ev.data || typeof ev.data.type !== 'string') return;
    const editor = content.get(id).entry.editor;
    if (ev.data.type === `${editor}:ready`) sendInit(id, frames.get(id), onError);
    else if (ev.data.type === `${editor}:changed` && ev.data.data) content.set(id, ev.data.data);
  });
}
