---
name: run-kinshoko
description: Run Kinshoko and look at it. Use to see or screenshot an interface change, demo it to the maintainer, or check the Windows-only shell from Linux.
---

# Run Kinshoko

The app runs only on Windows, but its interface is the same React code everywhere. Pick the narrowest way that shows the change.

## Interface in a browser (any system)

The real `<App />` on a sample backend, with generated colour blocks for images:

```bash
npx vite --config design/prototype/main-window-material/vite.config.ts   # port 1431, run in the background
```

Open `http://127.0.0.1:1431/design/prototype/main-window-material/?variant=now&deep&bar=0`. `variant=now` is the shipped interface; the other variants are old design proposals. Add `theme=dark`, `lang=en`, `inspector=1` (details panel open) or `notices` (pending notices).

For a screenshot, with the server running (needs Playwright, which cloud sessions have; elsewhere open the address in your own browser tool):

```bash
node .claude/skills/run-kinshoko/scripts/shot.cjs out.png "theme=dark&inspector=1" "button name to click" "next button"
```

It prints page errors and every command the sample backend has no reply for. An unanswered command fails in the page, so a toast reading `unknown` is the sample's gap, not a bug: add the reply to `replies` in `design/prototype/main-window-material/backend.ts`, typed by `src/bindings/`. The fixtures in `src/App.fixtures.tsx` and `src/App.*.fixtures.ts` show realistic replies.

For the subscribed-artist page with real pictures (signed in, 22 artists in every state), run `design/prototype/pixiv-artists/vite.config.ts` instead (port 1432) and shoot with the `shot.cjs` beside it; the parameters are in `design/prototype/README.md`.

This shows layout, text, motion and flow. It does not show pins, the capture overlay, the tray, real files, colour fidelity or WebView2 131 behaviour; those need Windows.

## The app itself (Windows)

`npm run dev`. Its data goes to `target\debug\data\`; closing the main window leaves it in the tray. The scripted runs are in `e2e/README.md`.

## Checking the shell from Linux

`src-tauri` compiles only for Windows. This type-checks it, tests included, but cannot link or run it, so its tests are left to CI:

```bash
apt-get update && apt-get install -y gcc-mingw-w64-x86-64
rustup target add x86_64-pc-windows-gnu
npm run vite:build
ORT_SKIP_DOWNLOAD=1 cargo check -p kinshoko --target x86_64-pc-windows-gnu --all-targets --locked
```
