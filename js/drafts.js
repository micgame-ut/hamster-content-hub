// Drafts: a draft is a content/... branch of the game repo. Save commits every changed file to it in one commit.
import { config } from './config.js';
import { hub } from './bus.js';
import { gh, repoPath, GitHubError } from './github.js';
import { content } from './content.js';
import { diff } from './diff.js';

/** Branch drafts start from and pull requests target: ?base= for testing, else the configured base. */
export const baseBranch = new URLSearchParams(location.search).get('base') || config.baseBranch;

/** kebab-case, at most 32 characters. */
const slug = text => (text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

/** Today as yyyymmdd. */
const today = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');

export const drafts = {
  /** True when a branch is a draft (only drafts can be saved to). */
  isDraft: branch => !!branch && branch.startsWith(config.draftPrefix),

  /** Names of every open draft branch, newest name first. */
  async list() {
    const refs = await gh.get(repoPath(`/git/matching-refs/heads/${config.draftPrefix}`));
    return (refs || []).map(r => r.ref.replace('refs/heads/', '')).sort().reverse();
  },

  /** Makes content/<login>-<yyyymmdd>-<name> from the base branch's head and returns its name. */
  async create(login, name) {
    const s = slug(name);
    if (!s) throw new GitHubError(0, 'Give the draft a short name, like "overclock buff".');
    const branch = `${config.draftPrefix}${slug(login)}-${today()}-${s}`;
    const base = await gh.get(repoPath(`/git/ref/heads/${encodeURIComponent(baseBranch)}`));
    try {
      await gh.post(repoPath('/git/refs'), { ref: `refs/heads/${branch}`, sha: base.object.sha });
    } catch (e) {
      if (e.status === 422) throw new GitHubError(422, `A draft named ${branch} already exists; pick another name or open it from the list.`);
      throw e;
    }
    hub.emit('draft:created', branch);
    return branch;
  },

  /** Commits every changed file to the loaded draft. Refuses if the branch moved since it was loaded. Returns the new commit sha. */
  async save(message) {
    const branch = content.branch;
    if (!this.isDraft(branch)) throw new GitHubError(0, `${branch} is not a draft. Make a new draft first; drafts keep ${baseBranch} safe.`);
    const files = content.dirty();
    if (files.length === 0) throw new GitHubError(0, 'Nothing changed since the last save.');

    const head = await gh.get(repoPath(`/git/ref/heads/${encodeURIComponent(branch)}`));
    if (head.object.sha !== content.headSha)
      throw new GitHubError(409, 'This draft changed on GitHub since you loaded it (someone else saved, or a merge). Copy your edits, reload the draft, then redo them.');

    const parent = await gh.get(repoPath(`/git/commits/${content.headSha}`));
    const blobs = await Promise.all(files.map(f => gh.post(repoPath('/git/blobs'), f.binary ? { content: f.base64, encoding: 'base64' } : { content: f.text, encoding: 'utf-8' })));
    const tree = await gh.post(repoPath('/git/trees'), {
      base_tree: parent.tree.sha,
      tree: files.map((f, i) => ({ path: f.path, mode: '100644', type: 'blob', sha: blobs[i].sha }))
    });
    const commit = await gh.post(repoPath('/git/commits'), {
      message: message || `content: update ${[...new Set(files.map(f => f.id))].join(', ')}`,
      tree: tree.sha,
      parents: [content.headSha]
    });
    try {
      await gh.patch(repoPath(`/git/refs/heads/${encodeURIComponent(branch)}`), { sha: commit.sha, force: false });
    } catch (e) {
      if (e.status === 422) throw new GitHubError(409, 'This draft changed on GitHub while saving. Reload the draft and save again.');
      throw e;
    }
    content.markSaved(commit.sha);
    hub.emit('draft:saved', { branch, sha: commit.sha, files: files.map(f => f.path) });
    return commit.sha;
  },

  /** True when the draft has saved commits the base branch lacks (a pull request needs at least one). */
  async hasSaves(branch = content.branch) {
    const cmp = await gh.get(repoPath(`/compare/${encodeURIComponent(baseBranch)}...${encodeURIComponent(branch)}`));
    return !!cmp && cmp.ahead_by > 0;
  },

  /** The open pull request from this draft, or null. */
  async findPr(branch = content.branch) {
    const prs = await gh.get(repoPath(`/pulls?state=open&head=${encodeURIComponent(config.owner + ':' + branch)}`));
    return prs && prs.length ? prs[0] : null;
  },

  /** Change lines for the whole draft against the base branch, grouped by content type. */
  async summary() {
    const groups = [];
    for (const [id, t] of content.types) {
      const baseText = await gh.readFile(`${config.contentRoot}/${t.entry.path}`, baseBranch);
      const before = baseText == null ? {} : JSON.parse(baseText);
      const lines = diff(before, t.data, t.schema, t.entry.title);
      if (lines.length) groups.push({ id, title: t.entry.title, lines });
    }
    return groups;
  },

  /** Markdown body for the pull request. */
  async body() {
    const groups = await this.summary();
    const parts = ['Content changes made in the content hub.', ''];
    for (const g of groups) parts.push(`### ${g.title}`, ...g.lines.map(l => `- ${l}`), '');
    if (!groups.length) parts.push('_No differences from the base branch._', '');
    parts.push('On merge, Unity imports these files automatically (Content/ is the source of truth for hub-made assets).');
    return { text: parts.join('\n'), groups };
  },

  /** Opens a pull request from the loaded draft into the base branch: a draft PR where the plan allows it, else a normal one. */
  async openPr() {
    const branch = content.branch;
    if (!this.isDraft(branch)) throw new GitHubError(0, 'Open a draft first.');
    if (content.dirty().length) throw new GitHubError(0, 'Save your changes before opening the pull request.');
    const { text, groups } = await this.body();
    if (!groups.length) throw new GitHubError(0, `This draft has no changes from ${baseBranch} yet.`);
    const name = branch.slice(config.draftPrefix.length).replace(/^.*?-\d{8}-/, '').replace(/-/g, ' ');
    const req = { title: `Content: ${name} (${groups.map(g => g.title.toLowerCase()).join(', ')})`, head: branch, base: baseBranch, body: text, draft: true };
    let pr;
    try { pr = await gh.post(repoPath('/pulls'), req); }
    catch (e) {
      if (e.status !== 422 || !/draft/i.test(e.detail || '')) throw e;
      pr = await gh.post(repoPath('/pulls'), { ...req, draft: false }); // draft PRs need a paid plan on private repos
    }
    hub.emit('pr:opened', { number: pr.number, url: pr.html_url, draft: pr.draft });
    return pr;
  },

  /** Turns a draft pull request into one ready for review (GraphQL only). */
  async markReady(pr) {
    await gh.graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { number } } }', { id: pr.node_id });
    hub.emit('pr:ready', { number: pr.number, url: pr.html_url });
  },

  /** After a save: refreshes the open pull request's summary, if there is one. */
  async refreshPr() {
    const pr = await this.findPr();
    if (!pr) return null;
    const { text } = await this.body();
    await gh.patch(repoPath(`/pulls/${pr.number}`), { body: text });
    return pr;
  }
};
