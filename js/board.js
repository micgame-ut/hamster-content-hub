// Drafts board: every content/... branch sorted into Drafts, In review and Ready from its pull request and reviews.
import { config } from './config.js';
import { gh, repoPath } from './github.js';
import { drafts, baseBranch } from './drafts.js';

/** Display name of a draft branch: what follows content/<login>-<yyyymmdd>-. */
export const draftName = branch => branch.slice(config.draftPrefix.length).replace(/^.*?-\d{8}-/, '').replace(/-/g, ' ');

/** Review verdict from a PR's reviews: the latest review per reviewer counts. */
function verdict(reviews) {
  const latest = new Map();
  for (const r of reviews || []) if (r.state !== 'COMMENTED' && r.state !== 'PENDING') latest.set(r.user.login, r.state);
  const states = [...latest.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'changes';
  if (states.includes('APPROVED')) return 'approved';
  return 'none';
}

export const board = {
  /** Cards for every draft: { branch, name, author, updated, files, pr, column, flag }. */
  async load() {
    const [branches, prs] = await Promise.all([
      drafts.list(),
      gh.get(repoPath('/pulls?state=open&per_page=100'))
    ]);
    const prByHead = new Map((prs || []).filter(p => p.head.ref.startsWith(config.draftPrefix)).map(p => [p.head.ref, p]));

    return Promise.all(branches.map(async branch => {
      const pr = prByHead.get(branch) || null;
      const [compare, reviews] = await Promise.all([
        gh.get(repoPath(`/compare/${encodeURIComponent(baseBranch)}...${encodeURIComponent(branch)}`)).catch(() => null),
        pr && !pr.draft ? gh.get(repoPath(`/pulls/${pr.number}/reviews`)).catch(() => []) : []
      ]);
      const last = compare && compare.commits.length ? compare.commits[compare.commits.length - 1] : null;
      const v = verdict(reviews);
      const column = !pr || pr.draft ? 'drafts' : v === 'approved' ? 'ready' : 'review';
      return {
        branch,
        name: draftName(branch),
        author: last ? (last.author ? last.author.login : last.commit.author.name) : branch.slice(config.draftPrefix.length).split('-20')[0],
        updated: last ? last.commit.author.date : null,
        files: compare ? compare.files.length : 0,
        ahead: compare ? compare.ahead_by : 0,
        behind: compare ? compare.behind_by : 0,
        pr,
        column,
        flag: v === 'changes' ? 'Changes requested' : pr && pr.draft ? 'Draft PR' : !pr ? 'No PR yet' : ''
      };
    }));
  }
};
