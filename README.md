# Hamster Content Hub

A static site where the Return of the Hamster team edits game content (items, constellation routes, and later waves and levels) without opening Unity.

- This repo holds **only site code**. Game data, schemas and art live in the private game repo under `Content/` and load in the browser after you sign in with GitHub.
- **Save** commits to a draft branch (`content/...`) of the game repo; **Open PR** opens a pull request into `main` for review. Unity imports the merged JSON automatically.
- No build step: plain HTML, CSS and ES modules. Preview with `node tools/serve.mjs` and open http://localhost:8080.
- No secrets belong here. GitHub sign-in is finished by a small Cloudflare Worker whose secret lives in Cloudflare, not in this repo.
