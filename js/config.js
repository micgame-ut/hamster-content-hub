// Site settings. No secrets live here: this repo is public.
export const config = {
  owner: 'micgame-ut',
  repo: 'Return-of-the-Hamster-Roguelite',
  baseBranch: 'main',
  contentRoot: 'Content',
  draftPrefix: 'content/',
  // Cloudflare Worker that finishes GitHub sign-in; empty until it is deployed (token sign-in still works).
  authUrl: 'https://hamster-hub-auth.pcjam-dev.workers.dev'
};
