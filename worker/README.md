# Sign-in Worker

`index.js` finishes "Sign in with GitHub" for the hub. It runs on Cloudflare Workers (free plan) and holds the GitHub App's client secret, which never goes in this repo or in the browser.

Flow: the hub opens `<worker>/login?origin=<hub>` in a popup → GitHub asks the user to authorize the app → GitHub returns to `<worker>/callback` → the Worker trades the code for a user access token and posts it to the hub window (only to an origin in `ALLOWED_ORIGINS`). The hub keeps the token in `sessionStorage` for that tab.

Why a GitHub App: its user tokens reach only the repos the app is installed on, with only the permissions it asks for (contents and pull requests). Collaborators on the game repo can sign in too, which personal fine-grained tokens can't do for someone else's repo.

## Setup (once)

### 1. Cloudflare Worker
1. Make a free account at dash.cloudflare.com.
2. Workers & Pages → Create → Create Worker → name it `hamster-hub-auth` → Deploy.
3. Edit code → replace everything with this folder's `index.js` → Deploy.
4. Note the Worker's URL, like `https://hamster-hub-auth.<account>.workers.dev`.

### 2. GitHub App
1. github.com → Settings → Developer settings → GitHub Apps → New GitHub App.
2. Name: anything unique, like `Hamster Content Hub`. Homepage URL: this repo's URL.
3. Callback URL: `<worker URL>/callback`. Leave "Expire user authorization tokens" on; leave "Request user authorization during installation" off.
4. Webhook: untick Active.
5. Repository permissions: Contents → Read and write; Pull requests → Read and write (Metadata read-only is added for you). Nothing else.
6. Where can this app be installed: Only on this account. Create.
7. On the app page: note the Client ID; Generate a new client secret and copy it (shown once).
8. Install App → your account → Only select repositories → the game repo.

### 3. Worker settings
Worker → Settings → Variables and secrets:
- `GITHUB_CLIENT_ID` (Text): the Client ID.
- `ALLOWED_ORIGINS` (Text): `http://localhost:8080,https://micgame-ut.github.io`.
- `GITHUB_CLIENT_SECRET` (Secret): the client secret.

Deploy, then set `authUrl` in `js/config.js` to the Worker URL.

## Rotating the secret
Generate a new client secret on the GitHub App page, paste it into the Worker's `GITHUB_CLIENT_SECRET`, deploy, then delete the old secret on GitHub.
