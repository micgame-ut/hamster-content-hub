// Collapsible side columns: the tools list (left) and the Errors / Changes panel (right) fold into thin rails so the
// editor gets the room. Each browser remembers its own choice. A folded panel still shows both counts (the Errors
// shake still fires); clicking a count opens the panel on that tab.
const KEYS = { sidebar: 'hub.sidebarCollapsed', panel: 'hub.panelCollapsed' };
const $ = id => document.getElementById(id);

function read(key) { try { return localStorage.getItem(key) === '1'; } catch { return false; } }
function write(key, on) { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* private mode: not remembered */ } }

/** Folds or opens one column, updates its button and remembers the choice. */
function set(which, collapsed) {
  const layout = document.querySelector('.layout');
  layout.classList.toggle(which === 'sidebar' ? 'side-collapsed' : 'panel-collapsed', collapsed);
  const btn = $(which === 'sidebar' ? 'sidebarToggle' : 'panelToggle');
  btn.setAttribute('aria-expanded', String(!collapsed));
  if (which === 'sidebar') {
    btn.innerHTML = collapsed ? '&#x203a;' : '&#x2039;';
    btn.title = collapsed ? 'Show the tools list' : 'Hide the tools list';
  } else {
    btn.innerHTML = collapsed ? '&#x2039;' : '&#x203a;';
    btn.title = collapsed ? 'Show Errors and Changes' : 'Hide Errors and Changes';
  }
  write(KEYS[which], collapsed);
}

const isCollapsed = which => document.querySelector('.layout').classList.contains(which === 'sidebar' ? 'side-collapsed' : 'panel-collapsed');

/** Wires the two toggles and restores the saved state. */
export function startLayout() {
  set('sidebar', read(KEYS.sidebar));
  set('panel', read(KEYS.panel));
  $('sidebarToggle').addEventListener('click', () => set('sidebar', !isCollapsed('sidebar')));
  $('panelToggle').addEventListener('click', () => set('panel', !isCollapsed('panel')));
  // The folded sidebar rail opens on a click anywhere in it.
  $('sidebar').addEventListener('click', e => { if (isCollapsed('sidebar') && e.target.id !== 'sidebarToggle') set('sidebar', false); });
  // A count on the folded panel opens it (main.js switches to that tab on the same click).
  for (const tab of document.querySelectorAll('.tabs button')) tab.addEventListener('click', () => { if (isCollapsed('panel')) set('panel', false); });
}
