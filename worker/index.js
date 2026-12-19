// Hamster Content Hub sign-in Worker (Cloudflare Workers, module syntax).
// Finishes "Sign in with GitHub" for the hub: GitHub sends the user back here with a one-time code, this Worker trades it
// for a user access token with the GitHub App's client secret, and hands the token to the hub window that opened the popup.
//
// Settings (Cloudflare dashboard → the Worker → Settings → Variables and secrets):
//   GITHUB_CLIENT_ID      text    the GitHub App's Client ID (public)
//   ALLOWED_ORIGINS       text    comma-separated hub origins, e.g. "http://localhost:8080,https://micgame-ut.github.io"
//   GITHUB_CLIENT_SECRET  secret  the GitHub App's client secret (never in this repo)
//
// Routes: GET /login?origin=<hub origin>  → redirects to GitHub
//         GET /callback?code=…&state=…    → posts { type:'hamster-auth', token | error } to the opener and closes

const COOKIE = 'hh_auth';
const COOKIE_MAX_AGE = 600; // seconds the user has to finish signing in on GitHub

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
    if (url.pathname === '/login') return login(url, env);
    if (url.pathname === '/callback') return callback(request, url, env);
    return new Response('Hamster Content Hub sign-in. Open the hub and click "Sign in with GitHub".', {
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }
};

/** Origins allowed to receive tokens. */
function allowed(env) {
  return (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
}

/** Starts sign-in: remembers the hub origin and a random state in a short-lived cookie, then sends the user to GitHub. */
function login(url, env) {
  const origin = (url.searchParams.get('origin') || '').replace(/\/$/, '');
  if (!allowed(env).includes(origin)) return new Response('This site is not allowed to sign in here.', { status: 403 });
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return new Response('Sign-in is not configured yet.', { status: 500 });

  const state = randomHex(16);
  const gh = new URL('https://github.com/login/oauth/authorize');
  gh.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  gh.searchParams.set('redirect_uri', `${url.origin}/callback`);
  gh.searchParams.set('state', state);
  gh.searchParams.set('allow_signup', 'false');
  return new Response(null, {
    status: 302,
    headers: {
      location: gh.toString(),
      'set-cookie': `${COOKIE}=${state}|${encodeURIComponent(origin)}; Path=/callback; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
      'cache-control': 'no-store'
    }
  });
}

/** Finishes sign-in: checks the state, trades the code for a token and posts it to the hub window. */
async function callback(request, url, env) {
  const cookie = readCookie(request, COOKIE);
  const [state, rawOrigin] = cookie ? cookie.split('|') : [];
  const origin = rawOrigin ? decodeURIComponent(rawOrigin) : '';
  if (!state || !allowed(env).includes(origin)) return page(null, { error: 'Sign-in expired. Close this window and try again.' });
  if (url.searchParams.get('state') !== state) return page(origin, { error: 'Sign-in check failed. Close this window and try again.' });
  if (url.searchParams.get('error')) return page(origin, { error: url.searchParams.get('error_description') || url.searchParams.get('error') });

  const code = url.searchParams.get('code');
  if (!code) return page(origin, { error: 'GitHub sent no sign-in code.' });

  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'hamster-content-hub-auth' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${url.origin}/callback`
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) return page(origin, { error: data.error_description || data.error || `GitHub answered ${res.status}.` });
  return page(origin, { token: data.access_token });
}

/** Small page that posts the result to the window that opened it (only to the hub's origin) and closes itself. */
function page(origin, result) {
  const nonce = randomHex(16);
  const message = JSON.stringify({ type: 'hamster-auth', ...result }).replace(/</g, '\\u003c');
  const target = JSON.stringify(origin || '').replace(/</g, '\\u003c');
  const text = result.error ? `Sign-in failed: ${escapeHtml(result.error)}` : 'Signed in. You can close this window.';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Hamster Content Hub sign-in</title></head>
<body style="font:15px system-ui,sans-serif;background:#0c0a14;color:#e8e4f0;padding:32px">
<p>${text}</p>
<script nonce="${nonce}">
  const target = ${target};
  if (target && window.opener) window.opener.postMessage(${message}, target);
  ${result.error ? '' : 'setTimeout(() => window.close(), 300);'}
</script></body></html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`,
      'set-cookie': `${COOKIE}=; Path=/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`
    }
  });
}

function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
