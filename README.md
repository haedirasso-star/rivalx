# RivalX online settings

The app reads `app.json` from this branch every time it starts, so these change without a new build:

- `server` / `key`: the game server (HTTPS) and its Nakama server key. Empty = the address built into the app.
- `media`: where game pictures, avatars and videos are served from (e.g. Cloudflare R2). Empty = GitHub Pages.
- `live`: the TOTV Live card on the home page. `show: false` hides it everywhere. It also follows the
  channel's own visible / on-air switch from the TOTV admin app.

The deploy and test-server workflows update `server` and `key` here by themselves.
