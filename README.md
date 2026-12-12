# YouTube Private Share

Chrome extension that adds a list of email addresses to "Share privately" on your Private videos in YouTube Studio. Nothing leaves your browser.

## Tampermonkey (recommended)
1. `node build-userscript.mjs` → `dist/youtube-private-share.user.js`; open it in Tampermonkey (Dashboard → Utilities → import from file, or paste into a new script).
2. Open https://studio.youtube.com — a panel appears bottom-right. On **Content**, click **Scan**; open a video's edit page and click **Diagnose** if "Visibility control not found" appears, then copy the output.
3. Dry run first, as below. The run survives page reloads (state stored via `GM_setValue`).

## Chrome extension (alternative)
## Install
1. `chrome://extensions` → enable Developer mode → **Load unpacked** → pick this folder.
2. Open https://studio.youtube.com and sign in.

## Use (dry run first!)
1. Click the extension icon, enter emails (max 50 — YouTube's limit per private video).
2. **Scan private videos**, untick any you don't want.
3. Leave **Dry run** ticked and Start on one video: it fills in the emails but doesn't save.
4. Untick Dry run, run on a single video, check it in Studio, then run the rest.

Invitees receive an email notification from YouTube (Studio's default) and need a Google account on that address.

## If it stops working
Studio's markup changes. All selectors are in `src/selectors.js` (currently **unverified** against a live page). On a Studio page open DevTools and run `__ytShareDebug()` — entries that are `false`/`0` for the page you're on need fixing.

## Tests
`node --test` (pure logic only: email parsing, queue state).
