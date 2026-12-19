// Entry point. Modules are wired in one at a time; for now the page shows the sign-in screen.
import { config } from './config.js';
import { hub } from './bus.js';

const $ = id => document.getElementById(id);

/** Shows a short message at the bottom of the page. */
export function toast(text, ms = 2400) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

$('signinGithub').disabled = !config.authUrl;
if (!config.authUrl) $('signinStatus').textContent = 'GitHub sign-in is not set up yet; use a personal token.';
hub.emit('boot', config);
