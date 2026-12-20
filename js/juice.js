// Hub shell feedback: stacked toasts (with a link or action), a GitHub status dot that pulses only while busy, the
// Errors count shaking once when it rises, confetti on Open PR, and a celebration when a draft's PR has been merged.
// Effects are hand-written (no libraries) and turn off under prefers-reduced-motion; the messages stay.
import { config } from './config.js';
import { hub } from './bus.js';
import { gh, repoPath } from './github.js';

/** How long each toast kind stays, in ms. */
const TOAST_MS = { info: 2400, success: 4000, error: 6000 };
/** Toasts stacked at once; the oldest goes first. */
const TOAST_MAX = 3;
/** Confetti for Open PR and for a merged draft: particle count and duration. */
const CONFETTI_PR = { count: 90, ms: 1400 };
const CONFETTI_MERGE = { count: 180, ms: 2200 };
/** Confetti colours: the hub's gold, cream, cyan and violet. */
const CONFETTI_COLORS = ['#f5c542', '#ece6d6', '#4fd6d0', '#b48cff'];
/** The status dot pulses only if a GitHub call takes longer than this. */
const BUSY_DELAY_MS = 150;
/** Merged draft PRs checked at sign-in (newest first). */
const MERGE_LOOKBACK = 20;

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = id => document.getElementById(id);

// ---------- toasts ----------
/** Shows a toast. kind: info | success | error. link: { href, label } opens in a new tab; action: { label, run }. */
export function toast(text, { kind = 'info', ms, link, action } = {}) {
  let host = $('toasts');
  if (!host) { host = Object.assign(document.createElement('div'), { id: 'toasts', className: 'toasts' }); document.body.append(host); } // a cached older page lacks it
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const msg = document.createElement('span');
  msg.textContent = text;
  t.append(msg);
  if (link) { const a = Object.assign(document.createElement('a'), { href: link.href, target: '_blank', rel: 'noopener', textContent: link.label }); t.append(a); }
  if (action) { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: action.label }); b.onclick = () => { action.run(); dismiss(t); }; t.append(b); }
  host.append(t);
  while (host.children.length > TOAST_MAX) host.firstElementChild.remove();
  requestAnimationFrame(() => t.classList.add('show'));
  let timer = setTimeout(() => dismiss(t), ms ?? TOAST_MS[kind]);
  t.onmouseenter = () => clearTimeout(timer);                           // hovering keeps it, so links can be clicked
  t.onmouseleave = () => { timer = setTimeout(() => dismiss(t), 1500); };
  return t;
}
function dismiss(t) { t.classList.remove('show'); setTimeout(() => t.remove(), 220); }

// ---------- status dot ----------
let busyTimer = null;
function onBusy() { clearTimeout(busyTimer); busyTimer = setTimeout(() => { const d = $('netDot'); if (d) { d.classList.add('busy'); d.title = 'Talking to GitHub…'; } }, BUSY_DELAY_MS); }
function onIdle() { clearTimeout(busyTimer); const d = $('netDot'); if (d) { d.classList.remove('busy'); d.title = 'GitHub: idle'; } }

// ---------- errors shake ----------
let lastErrors = 0;
function onValidation(errors) {
  const n = errors.length, tab = $('errorCount').parentElement;
  tab.classList.toggle('has', n > 0);
  if (n > lastErrors && !reduced()) { tab.classList.remove('shake'); void tab.offsetWidth; tab.classList.add('shake'); }
  lastErrors = n;
}

// ---------- confetti ----------
/** Bursts confetti from a point (default: top centre) on a full-window canvas that removes itself. */
export function confetti({ count, ms }, from) {
  if (reduced()) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  document.body.append(c);
  const g = c.getContext('2d'), s = devicePixelRatio;
  const ox = (from ? from.x : innerWidth / 2) * s, oy = (from ? from.y : 40) * s;
  const parts = Array.from({ length: count }, () => {
    const a = (from ? -Math.PI / 2 : Math.PI / 2) + (Math.random() - 0.5) * (from ? 1.9 : 2.6), v = (4 + Math.random() * 9) * s;
    return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.4,
      w: (5 + Math.random() * 5) * s, h: (3 + Math.random() * 3) * s, c: CONFETTI_COLORS[Math.random() * CONFETTI_COLORS.length | 0] };
  });
  const start = performance.now();
  (function frame(now) {
    const k = (now - start) / ms;
    if (k >= 1) { c.remove(); return; }
    g.clearRect(0, 0, c.width, c.height);
    g.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    for (const p of parts) {
      p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.22 * s; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.scale(1, Math.cos(p.r * 2)); g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
    }
    requestAnimationFrame(frame);
  })(start);
}
const centreOf = el => { const r = el ? el.getBoundingClientRect() : null; return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; };

// ---------- merged drafts ----------
const draftLabel = ref => ref.slice(config.draftPrefix.length).replace(/^.*?-\d{8}-/, '').replace(/-/g, ' ');
/** Celebrates draft PRs by this user merged since the last visit. The first visit only records them (no backlog party). */
async function checkMerged(user) {
  if (!user) return;
  const key = `hh_merged_${user.login}`;
  let prs;
  try { prs = await gh.get(repoPath(`/pulls?state=closed&sort=updated&direction=desc&per_page=${MERGE_LOOKBACK}`)); } catch { return; }
  const mine = (prs || []).filter(p => p.merged_at && p.head.ref.startsWith(config.draftPrefix) && p.user && p.user.login === user.login);
  const stored = localStorage.getItem(key);
  const seen = new Set(stored ? JSON.parse(stored) : []);
  const fresh = stored ? mine.filter(p => !seen.has(p.number)) : [];
  localStorage.setItem(key, JSON.stringify([...new Set([...seen, ...mine.map(p => p.number)])].slice(-200)));
  if (!fresh.length) return;
  confetti(CONFETTI_MERGE);
  const p = fresh[0];
  toast(fresh.length === 1 ? `“${draftLabel(p.head.ref)}” is in the game` : `${fresh.length} of your drafts are in the game`,
    { kind: 'success', ms: 8000, link: { href: p.html_url, label: `PR #${p.number}` } });
}

/** Wires the feedback to the hub's events. Call once at start. */
export function startJuice() {
  hub.on('net:busy', onBusy);
  hub.on('net:idle', onIdle);
  hub.on('validation:changed', onValidation);
  hub.on('auth:changed', user => { if (user) checkMerged(user); });
  hub.on('draft:saved', ({ branch, sha }) => toast(`Saved to ${branch.slice(config.draftPrefix.length)}`,
    { kind: 'success', link: { href: `https://github.com/${config.owner}/${config.repo}/commit/${sha}`, label: sha.slice(0, 7) } }));
  hub.on('pr:opened', ({ number, url }) => {
    confetti(CONFETTI_PR, centreOf($('openPr')));
    toast(`Opened PR #${number}`, { kind: 'success', link: { href: url, label: 'View on GitHub' } });
  });
}
