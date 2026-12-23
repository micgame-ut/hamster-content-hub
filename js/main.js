// Entry point: sign-in, then content for a branch; drafts and editors are wired in as they are built.
import { config } from './config.js';
import { hub } from './bus.js';
import { auth } from './auth.js';
import { content } from './content.js';
import { drafts, baseBranch } from './drafts.js';
import { diff } from './diff.js';
import { board } from './board.js';
import { validateAll, resetValidation } from './validate.js';
import { hasEditor, showEditor, hideEditors, clearEditors, listenToEditors, notifySaved } from './editors.js';
import { toast as juiceToast, startJuice } from './juice.js';
import { startLayout } from './layout.js';

startJuice();
startLayout();

const $ = id => document.getElementById(id);
/** Makes an element with properties and children. */
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

/** Branch to start on: ?branch= in the address (for testing a branch before it merges), else the base branch. */
const startBranch = new URLSearchParams(location.search).get('branch') || baseBranch;

/** Shows a short message at the bottom of the page (5 s or longer reads as an error). */
export function toast(text, ms = 2400) { juiceToast(text, { kind: ms >= 5000 ? 'error' : 'info', ms }); }

/** Runs a sign-in attempt, showing its error under the form. */
async function attempt(fn) {
  $('signinStatus').textContent = '';
  try { await fn(); }
  catch (e) { $('signinStatus').textContent = e.message || String(e); }
}

/** Sidebar: one button per content type in hub.json. */
function renderTypes() {
  const list = $('typeList');
  list.replaceChildren();
  for (const [id, t] of content.types) {
    const b = el('button', { type: 'button', className: 'navlink', textContent: t.entry.title });
    b.dataset.type = id;
    b.addEventListener('click', () => openType(id));
    list.append(el('li', {}, b));
  }
}

/** Main area: the chosen type. Until its editor is ported this shows what was loaded. */
function openType(id) {
  const t = content.get(id);
  for (const b of document.querySelectorAll('.navlink')) b.classList.toggle('active', b.dataset.type === id);
  $('boardHost').hidden = true;
  currentType = id;
  const host = $('editorHost');
  host.hidden = false;
  host.querySelector('.placeholder')?.remove();
  if (hasEditor(id)) { showEditor(id, host); return; }
  hideEditors();
  const rows = Array.isArray(t.data.items) ? `${t.data.items.length} rows` : Array.isArray(t.data.game) ? `${t.data.game.length} phases` : Array.isArray(t.data.enemies) ? `${t.data.enemies.length} edited` : '';
  host.append(el('div', { className: 'placeholder' },
    el('h1', { textContent: t.entry.title }),
    el('p', { textContent: `${config.contentRoot}/${t.entry.path} on ${content.branch} · ${rows}` }),
    el('p', { textContent: `Schema: ${t.schema ? t.schema.title : 'missing'} · Catalogs: ${Object.keys(t.catalogs).join(', ') || 'none'}` }),
    el('p', { className: 'dim', textContent: `The ${t.entry.editor} editor moves in here next.` })));
}

/** Changes panel: readable lines for every edit since the last save. */
function renderChanges() {
  const files = content.dirty();
  const lines = [];
  for (const f of files) {
    if (f.binary) { lines.push(`Art: ${f.asset} (${Math.max(1, Math.round(f.size / 1024))} KB)`); continue; }
    const t = content.get(f.id);
    lines.push(...diff(JSON.parse(f.before), t.data, t.schema, t.entry.title));
  }
  $('changeCount').textContent = lines.length;
  $('changeList').replaceChildren(...lines.map(l => el('li', { textContent: l })));
  $('saveDraft').disabled = files.length === 0 || errorCount > 0;
  $('saveDraft').title = errorCount ? 'Fix the errors first' : '';
  $('saveDraft').textContent = drafts.isDraft(content.branch) ? 'Save' : 'Save as draft';
  updatePrButton();
}

/** Problems found by the last validation; Save and Open PR wait until it is 0. */
let errorCount = 0;

/** Validates everything and fills the Errors panel (debounced while typing). */
function scheduleValidation() {
  clearTimeout(scheduleValidation.t);
  scheduleValidation.t = setTimeout(async () => {
    let errors;
    try { errors = await validateAll(); }
    catch (e) { errors = [{ text: e.message }]; }
    errorCount = errors.length;
    $('errorCount').textContent = errorCount;
    $('errorList').replaceChildren(...errors.map(x => el('li', { textContent: x.text })));
    hub.emit('validation:changed', errors);
    renderChanges();
  }, 250);
}

/** The pull request for the loaded draft (null when none), refreshed on load, save and open. */
let currentPr = null;
/** True once the loaded draft has saves the base branch lacks; Open PR waits for it. */
let draftHasSaves = false;
/** The content type on screen, kept when another branch loads. */
let currentType = null;

/** PR button: Open PR, Mark ready for review (draft PR) or View PR (open for review). */
function updatePrButton() {
  const b = $('openPr');
  const onDraft = drafts.isDraft(content.branch);
  if (currentPr && currentPr.draft) { b.textContent = 'Mark ready for review'; b.disabled = false; }
  else if (currentPr) { b.textContent = `View PR #${currentPr.number}`; b.disabled = false; }
  else {
    b.textContent = 'Open PR';
    b.disabled = !onDraft || !draftHasSaves || content.dirty().length > 0 || errorCount > 0;
    b.title = onDraft && !draftHasSaves ? 'Save at least once first' : '';
  }
}

/** Looks up the loaded draft's pull request. */
async function refreshPrState() {
  currentPr = null;
  draftHasSaves = false;
  if (drafts.isDraft(content.branch)) {
    try { [currentPr, draftHasSaves] = await Promise.all([drafts.findPr(), drafts.hasSaves()]); } catch (e) { toast(e.message, 6000); }
  }
  updatePrButton();
}

/** Loads a branch and redraws everything that depends on it. */
async function loadBranch(branch) {
  clearEditors();
  $('editorHost').hidden = false;
  $('editorHost').replaceChildren(el('p', { className: 'placeholder', textContent: `Loading ${branch}…` }));
  try {
    await content.load(branch);
    resetValidation();
    scheduleValidation();
    renderTypes();
    renderChanges();
    refreshPrState();
    const keep = currentType && content.types.has(currentType) ? currentType : content.types.keys().next().value; // stay on the open editor
    if (keep) openType(keep);
  } catch (e) {
    $('editorHost').replaceChildren(el('p', { className: 'placeholder error', textContent: e.message || String(e) }));
  }
}

hub.on('auth:changed', user => {
  $('signin').hidden = !!user;
  $('branchBox').hidden = $('actionBox').hidden = $('panel').hidden = !user;
  $('userBox').replaceChildren();
  if (!user) { $('editorHost').hidden = true; $('typeList').replaceChildren(); return; }
  const out = el('button', { type: 'button', textContent: 'Sign out' });
  out.addEventListener('click', () => auth.signOut());
  $('userBox').append(el('span', { textContent: user.login }), ' ', out);
  toast(`Signed in as ${user.login}`);
  loadBranch(startBranch);
});
hub.on('content:edited', () => { renderChanges(); scheduleValidation(); });
hub.on('branch:changed', () => fillPicker());

/** Draft picker: the base branch plus every open draft, with the loaded branch selected. */
async function fillPicker() {
  let names = [];
  try { names = await drafts.list(); } catch (e) { toast(e.message, 6000); }
  const all = [baseBranch, ...names];
  if (content.branch && !all.includes(content.branch)) all.push(content.branch);
  $('branchPicker').replaceChildren(...all.map(n => el('option', { value: n, textContent: n === baseBranch ? `${n} (read only)` : n, selected: n === content.branch })));
}

/** Asks before throwing away unsaved edits. */
const okToLeave = () => content.dirty().length === 0 || confirm('You have unsaved changes. Leave them?');

$('branchPicker').addEventListener('change', e => {
  if (okToLeave()) loadBranch(e.target.value);
  else e.target.value = content.branch;
});

/** New draft dialog; when it opens with unsaved edits on the base branch, they move into the new draft. */
async function newDraft(carryEdits) {
  $('draftStatus').textContent = '';
  $('draftName').value = '';
  $('draftDialog').showModal();
  $('draftDialog').onclose = async () => {
    if ($('draftDialog').returnValue !== 'ok') return;
    try {
      const kept = carryEdits ? new Map([...content.types].map(([id, t]) => [id, t.data])) : null;
      const branch = await drafts.create(auth.user.login, $('draftName').value);
      await loadBranch(branch);
      if (kept) for (const [id, data] of kept) content.set(id, data);
      toast(`Draft ${branch} created`);
    } catch (e) { toast(e.message, 5000); }
  };
}

$('newDraft').addEventListener('click', () => { if (okToLeave()) newDraft(false); });
$('saveDraft').addEventListener('click', async () => {
  if (!drafts.isDraft(content.branch)) { newDraft(true); return; }
  $('saveDraft').disabled = true;
  try {
    const sha = await drafts.save();
    draftHasSaves = true;
    notifySaved(sha);
    if (currentPr) { await drafts.refreshPr(); toast(`Saved; PR #${currentPr.number} summary updated`); }
  }
  catch (e) { toast(e.message, 6000); }
  renderChanges();
});
$('openPr').addEventListener('click', async () => {
  const b = $('openPr');
  b.disabled = true;
  try {
    if (currentPr && currentPr.draft) { await drafts.markReady(currentPr); toast(`PR #${currentPr.number} is ready for review`); }
    else if (currentPr) { window.open(currentPr.html_url, '_blank', 'noopener'); }
    else { const pr = await drafts.openPr(); window.open(pr.html_url, '_blank', 'noopener'); }
  } catch (e) { toast(e.message, 6000); }
  await refreshPrState();
});
/** Drafts board: three columns of cards, loaded fresh each time it opens. */
async function showBoard() {
  for (const b of document.querySelectorAll('.navlink')) b.classList.toggle('active', b.dataset.view === 'board');
  $('editorHost').hidden = true;
  const host = $('boardHost');
  host.hidden = false;
  const refresh = el('button', { type: 'button', textContent: 'Refresh' });
  refresh.addEventListener('click', showBoard);
  host.replaceChildren(el('div', { className: 'boardhead' }, el('h1', { textContent: 'Drafts board' }), refresh), el('p', { className: 'placeholder dim', textContent: 'Loading drafts…' }));
  let cards;
  try { cards = await board.load(); }
  catch (e) { host.lastChild.textContent = e.message; host.lastChild.className = 'placeholder error'; return; }
  const columns = [['drafts', 'Drafts', 'Being edited; no pull request yet, or a draft PR.'], ['review', 'In review', 'Pull request open, waiting for a review.'], ['ready', 'Ready', 'Approved; merge on GitHub to send it to the game.']];
  host.lastChild.replaceWith(el('div', { className: 'columns' }, ...columns.map(([key, title, hint]) => {
    const mine = cards.filter(c => c.column === key);
    return el('section', { className: 'column' },
      el('h2', { textContent: `${title} ` }, el('span', { className: 'dim', textContent: String(mine.length) })),
      el('p', { className: 'dim hint', textContent: hint }),
      ...mine.map(card));
  })));
}

/** One draft card. */
function card(c) {
  const open = el('button', { type: 'button', textContent: 'Open draft' });
  open.addEventListener('click', async () => { if (!okToLeave()) return; await loadBranch(c.branch); });
  const buttons = [open];
  if (c.pr) {
    const view = el('button', { type: 'button', textContent: `PR #${c.pr.number}` });
    view.addEventListener('click', () => window.open(c.pr.html_url, '_blank', 'noopener'));
    buttons.push(view);
  }
  const when = c.updated ? new Date(c.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return el('article', { className: 'card' },
    el('h3', { textContent: c.name }),
    el('p', { className: 'meta', textContent: when ? `${c.author} · ${when}` : `${c.author} · no saves yet` }),
    el('p', { className: 'meta', textContent: `${c.files} file${c.files === 1 ? '' : 's'} changed · ${c.ahead} save${c.ahead === 1 ? '' : 's'}${c.behind ? ` · ${c.behind} behind ${baseBranch}` : ''}` }),
    c.flag ? el('p', { className: c.flag === 'Changes requested' ? 'flag warn' : 'flag', textContent: c.flag }) : '',
    el('div', { className: 'cardbuttons' }, ...buttons));
}

document.querySelector('[data-view="board"]').addEventListener('click', () => { if (auth.user) showBoard(); });
window.addEventListener('beforeunload', e => { if (content.dirty().length) e.preventDefault(); });

// Local testing only: the console can reach the modules (no editors exist yet to make edits with).
if (location.hostname === 'localhost') window.hubDebug = { content, drafts, hub };

$('signinGithub').disabled = !config.authUrl;
if (!config.authUrl) $('signinStatus').textContent = 'GitHub sign-in is not set up yet; use a personal token.';
$('signinGithub').addEventListener('click', () => attempt(() => auth.signInWithGitHub()));
$('tokenUse').addEventListener('click', () => attempt(async () => { await auth.useToken($('tokenInput').value); $('tokenInput').value = ''; }));
$('tokenInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('tokenUse').click(); });
for (const tab of document.querySelectorAll('.tabs button')) tab.addEventListener('click', () => {
  for (const t of document.querySelectorAll('.tabs button')) t.classList.toggle('active', t === tab);
  $('errorList').hidden = tab.dataset.tab !== 'errors';
  $('changeList').hidden = tab.dataset.tab !== 'changes';
});

listenToEditors(message => toast(message, 5000), openType);
hub.emit('boot', config);
auth.restore();
