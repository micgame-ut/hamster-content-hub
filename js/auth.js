// Sign-in. The token lives in sessionStorage, so it is forgotten when the tab closes.
import { config } from './config.js';
import { hub } from './bus.js';
import { gh, repoPath, setToken, GitHubError } from './github.js';

const KEY = 'hamster-hub-token';

export const auth = {
  /** The signed-in user ({ login, name, avatar }) or null. */
  user: null,

  /** Signs in again with this tab's saved token, if any. Never throws. */
  async restore() {
    const saved = sessionStorage.getItem(KEY);
    if (!saved) return null;
    try { return await this.useToken(saved); } catch { return null; }
  },

  /** Checks a token: it must belong to a user who can push to the game repo. Throws a GitHubError with a readable message. */
  async useToken(value) {
    const t = (value || '').trim();
    if (!t) throw new GitHubError(0, 'Paste a token first.');
    setToken(t);
    try {
      const user = await gh.get('/user');
      const repo = await gh.get(repoPath());
      if (!repo.permissions || !repo.permissions.push)
        throw new GitHubError(403, 'This account can read the game repo but not write to it. Ask for write access, or give the token Contents: read and write.');
      sessionStorage.setItem(KEY, t);
      this.user = { login: user.login, name: user.name || user.login, avatar: user.avatar_url };
      hub.emit('auth:changed', this.user);
      return this.user;
    } catch (e) {
      setToken(null);
      sessionStorage.removeItem(KEY);
      throw e;
    }
  },

  /** Opens the Cloudflare Worker sign-in popup and waits for it to post the token back. */
  signInWithGitHub() {
    if (!config.authUrl) return Promise.reject(new GitHubError(0, 'GitHub sign-in is not set up yet; use a personal token.'));
    const workerOrigin = new URL(config.authUrl).origin;
    const popup = window.open(`${config.authUrl}/login?origin=${encodeURIComponent(location.origin)}`, 'hamster-auth', 'width=620,height=720');
    if (!popup) return Promise.reject(new GitHubError(0, 'The sign-in window was blocked. Allow pop-ups for this site.'));
    return new Promise((resolve, reject) => {
      const onMessage = e => {
        if (e.origin !== workerOrigin || !e.data || e.data.type !== 'hamster-auth') return;
        cleanup();
        if (e.data.error) reject(new GitHubError(0, 'GitHub sign-in failed: ' + e.data.error));
        else this.useToken(e.data.token).then(resolve, reject);
      };
      const timer = setInterval(() => { if (popup.closed) { cleanup(); reject(new GitHubError(0, 'Sign-in window closed.')); } }, 500);
      const cleanup = () => { window.removeEventListener('message', onMessage); clearInterval(timer); };
      window.addEventListener('message', onMessage);
    });
  },

  /** Forgets the token and tells the page. */
  signOut() {
    setToken(null);
    sessionStorage.removeItem(KEY);
    this.user = null;
    hub.emit('auth:changed', null);
  }
};
