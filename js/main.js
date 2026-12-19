// Entry point: sign-in now; content, drafts and editors are wired in as they are built.
import { config } from './config.js';
import { hub } from './bus.js';
import { auth } from './auth.js';

const $ = id => document.getElementById(id);

/** Shows a short message at the bottom of the page. */
export function toast(text, ms = 2400) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

/** Runs a sign-in attempt, showing its error under the form. */
async function attempt(fn) {
  $('signinStatus').textContent = '';
  try { await fn(); }
  catch (e) { $('signinStatus').textContent = e.message || String(e); }
}

/** Swaps the sign-in screen and the editor chrome when the user changes. */
hub.on('auth:changed', user => {
  $('signin').hidden = !!user;
  $('branchBox').hidden = $('actionBox').hidden = $('panel').hidden = !user;
  $('userBox').replaceChildren();
  if (!user) return;
  const name = document.createElement('span');
  name.textContent = user.login;
  const out = document.createElement('button');
  out.type = 'button';
  out.textContent = 'Sign out';
  out.addEventListener('click', () => auth.signOut());
  $('userBox').append(name, ' ', out);
  toast(`Signed in as ${user.login}`);
});

$('signinGithub').disabled = !config.authUrl;
if (!config.authUrl) $('signinStatus').textContent = 'GitHub sign-in is not set up yet; use a personal token.';
$('signinGithub').addEventListener('click', () => attempt(() => auth.signInWithGitHub()));
$('tokenUse').addEventListener('click', () => attempt(async () => { await auth.useToken($('tokenInput').value); $('tokenInput').value = ''; }));
$('tokenInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('tokenUse').click(); });

hub.emit('boot', config);
auth.restore();
