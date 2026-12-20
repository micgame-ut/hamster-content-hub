// Thin wrapper over the GitHub REST and GraphQL APIs. The token is held in memory here; auth.js decides where it comes from.
import { config } from './config.js';
import { hub } from './bus.js';

const API = 'https://api.github.com';
const RAW = 'application/vnd.github.raw+json';
let token = null;

/** Requests in flight; the bus hears net:busy when the first starts and net:idle when the last ends (status dot). */
let inflight = 0;
function track(delta) { const was = inflight; inflight = Math.max(0, inflight + delta); if (!was && inflight) hub.emit('net:busy'); else if (was && !inflight) hub.emit('net:idle'); }

/** Sets (or clears, with null) the token sent on every request. */
export function setToken(value) { token = value || null; }

/** An API failure with the HTTP status and a message fit to show the user. */
export class GitHubError extends Error {
  constructor(status, message, detail) { super(message); this.status = status; this.detail = detail; }
}

/** Plain-English message for a failed request. */
function explain(status, apiMessage) {
  if (status === 401) return 'Sign-in expired or the token is not valid. Sign in again.';
  if (status === 403) return /rate limit/i.test(apiMessage) ? 'GitHub rate limit reached; try again in a few minutes.' : 'GitHub refused this: the token lacks access to the game repo.';
  if (status === 404) return 'Not found, or this account cannot see the game repo.';
  if (status === 409) return 'Conflict: the draft changed on GitHub since it was loaded. Reload the draft.';
  if (status === 422) return 'GitHub rejected the request: ' + apiMessage;
  return `GitHub error ${status}: ${apiMessage}`;
}

/** Sends one request. JSON in and out, or raw text when accept is RAW. */
async function request(method, path, body, accept) {
  const headers = { Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res, text;
  track(1);
  try {
    res = await fetch(path.startsWith('http') ? path : API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    text = res.status === 204 ? '' : await res.text();
  } catch (e) {
    throw new GitHubError(0, 'Could not reach GitHub. Check the connection.', String(e));
  } finally { track(-1); }
  if (res.status === 204) return null;
  if (!res.ok) {
    let apiMessage = text;
    try { apiMessage = JSON.parse(text).message || text; } catch { /* not JSON */ }
    throw new GitHubError(res.status, explain(res.status, apiMessage), text);
  }
  if (accept === RAW) return text;
  return text ? JSON.parse(text) : null;
}

/** Path of the game repo's endpoint, e.g. repo('/pulls') -> /repos/owner/name/pulls. */
export const repoPath = (suffix = '') => `/repos/${config.owner}/${config.repo}${suffix}`;

/** Encodes a file path for the contents API, keeping the slashes. */
const encodePath = p => p.split('/').map(encodeURIComponent).join('/');

export const gh = {
  get: path => request('GET', path),
  post: (path, body) => request('POST', path, body ?? {}),
  patch: (path, body) => request('PATCH', path, body ?? {}),
  put: (path, body) => request('PUT', path, body ?? {}),
  del: path => request('DELETE', path),

  /** Runs a GraphQL query; throws on GraphQL errors. */
  async graphql(query, variables) {
    const res = await request('POST', '/graphql', { query, variables });
    if (res && res.errors && res.errors.length) throw new GitHubError(200, 'GitHub GraphQL: ' + res.errors[0].message, JSON.stringify(res.errors));
    return res.data;
  },

  /** Text of a game repo file on a branch, or null when the file does not exist there. */
  async readFile(path, ref) {
    try { return await request('GET', repoPath(`/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`), undefined, RAW); }
    catch (e) { if (e.status === 404) return null; throw e; }
  },

  /** Raw bytes of a game repo file on a branch (for models and images). */
  async readBinary(path, ref) {
    const headers = { Accept: RAW, 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) headers.Authorization = 'Bearer ' + token;
    track(1);
    try {
      const res = await fetch(API + repoPath(`/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`), { headers, cache: 'no-store' });
      if (!res.ok) throw new GitHubError(res.status, explain(res.status, res.statusText));
      return await res.arrayBuffer();
    } finally { track(-1); }
  }
};
