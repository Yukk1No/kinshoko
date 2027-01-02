# Kinshoko

## How work goes here

The team's way of working comes from Matt Pocock's skills, kept as identical copies in `.claude/skills/` (Claude Code) and `.agents/skills/` (Codex and other harnesses); `ask-matt` maps them. `CLAUDE.md` only imports this file, so every harness reads the same instructions. What matters is the thinking behind them, not running each one:

- Settle what to build before building it. Ask until the open questions are answered, in the words of `GLOSSARY.md`; record a lasting decision as an ADR in `docs/adr/`. A question that talk cannot settle (a state model, a screen you have to see) gets a throwaway prototype, and the answer goes back into the plan.
- Cut work small enough to finish and verify in one sitting. A build that spans sessions becomes a spec and tickets, each a thin slice through every layer, with what blocks it written down.
- Build one behaviour at a time and prove it: a failing test first, then the code that passes it.
- A bug gets a command that reproduces it before any theory about the cause.
- Review a diff for two things: does it follow this repo's rules, and does it do what the issue asked. A PR shows the smallest picture of the change, evidence that it works, and whether it can be undone.
- When something goes wrong, change the environment so it cannot happen again: a mechanical mistake becomes a check, a judgement call becomes a written rule.
- Most sessions here run unattended. Where a skill says to ask or confirm (which seams to test, which commit to review against), take the answer from the issue or choose the sensible default, such as `origin/main` for a review, and name the choice in the PR. Ask the maintainer when the answer changes what the artist sees or cannot be undone.
- Review comments and board messages from other agents are claims to check against the code: fix what holds, and answer what does not with the evidence.
- Keep a PR to its issue. List other problems you notice at the end of the PR, so that each fix is reviewed and reverted on its own.
- Interface work leans on `design/ui-system/` and `impeccable`; `.claude/rules/interface.md` points to the right file when you touch those paths.
- Other agents and the maintainer coordinate on the Vercel Board, `kinshoko` channel (`board` skill).

## Branches

Development trunk is `main`: branch from it and open every PR against it, docs and triage included. Keep `main` releasable: a feature that spans several PRs stays out of sight in the app until its last PR lands. A fix to a shipped version that cannot wait for the next release goes to the maintenance branch `maint/<major>.<minor>` (created from that version's tag when first needed) and is then merged back into `main`.

Before publishing a release (beta, rc or final), work through the “每次发布” section of `docs/validation/release-checklist.md` item by item.

Before changing `.github/workflows/`, read `docs/agents/github-actions.md`.

## Checks

To report whether checks pass, use `npm run check` (`--rust` adds the Rust checks; usage at the top of `scripts/check.mjs`). Its exit code covers every step. A test run piped into `tail` or `grep` reports that tool's exit code instead, so read such output only for detail. `--rust` builds the application shell, so the `src-tauri/build.rs` command checks run, and nextest covers `kinshoko-core`, `kinshoko-dpapi`, and `kinshoko-tagger`; for full workspace parity with CI (including `pin-shell` and the `kinshoko` shell's `#[test]` guards), run `cargo nextest run --workspace --exclude pin-render --locked`.

While working, run the tests for what you changed (`npm run check -- <filter>`), then `npm run check` once before pushing. A check that passed still holds until a file it covers changes. Check as widely as you need for work that is hard to undo or reproduce: library data migration, locking and safe mode, intermittent bugs.

For a change the artist can see, look at it running: the `run-kinshoko` skill opens the real interface in a browser on any system, cloud sessions included, and says what only a Windows build can show.

## Runtime baseline

The frontend runs only in WebView2 on Windows; the baseline is Chromium 131.
Use features within the baseline directly: no fallbacks, vendor prefixes or feature detection. Newer features go behind `@supports` or feature detection and only enhance.
Use `modern-web-guidance` when you need a browser feature you are unsure of; its own “execute first for every task” and its closing report section do not apply here, and its fallbacks are judged against this baseline.
Change this number together with `build.target` in `vite.config.ts` and the CI runner image.

## Interface text

Text the artist sees goes into `src/i18n/locales` (Rust-drawn tray, dialog and pin text into `src-tauri/src/ui_text.rs`), and a Rust failure shown in the interface is an error code (`ErrorKind`); Chinese that only reaches logs carries `// 不上界面：<reason>` on the line above its item. The CI job “写死的界面文字” fails on any other Chinese line.

Before writing or reviewing interface copy (text in the app, prototypes, design notes), read `design/ui-system/interface-text-rules.md`: plain, everyday Chinese with neutral verbs.

## Architecture

Each rule names the path new code takes and the scan test that holds it. A file that must stay outside the path goes into that test's allowlist with its reason; delete the entry once the file moves onto the path.

### Frontend

- Backend state reaches the interface through `createBackendMirror` (`src/ipc/backendMirror.ts`) and `useBackendMirror`. A write that succeeded hands the new state to the mirror's `accept`; a failed read is reported once through `useMirrorErrorReport` (`src/ipc/useBackendMirror.ts`). A hand-written boolean guard such as `let alive = true` is allowed only in the files listed in `src/ipc/handwrittenMirror.guard.test.ts`. A module-level mirror is declared in `src/state/<domain>.ts`. A mirror that re-reads when the backend changes declares `topics` (the topic list is in `src/ipc/stateEvents.ts` and matches `state_topics` in `src-tauri/src/window_events.rs`); it writes its own `listen` only to `accept` an event's payload. Broadcast events are listened to only through `src/ipc/stateEvents.ts`. The same guard test lists the files allowed outside each rule.
- An error shown to the artist goes through `errorText()`, and code branches on an error with `isErrorCode()` (`src/ipc/commandError.ts`), by its code and never its text; `src/ipc/errorTextUsage.test.ts` holds the display side.
- Pages, dialogs and media cards are built on the L1 primitives `PageFrame`, `DialogShell` / `AlertDialog` and `MediaCardFrame`; their rules are under “L1 骨架原语” in `design/ui-system/components.md`. A modal dialog is a `DialogShell` with `purpose` `info`, `form` or `required`, or for a destructive confirmation an `AlertDialog`. `src/ui/l1-primitives.styles.test.ts` rejects Base UI dialog imports, hand-written `k-dialog-x` / `k-dialog-foot`, rewritten header heights and copied card outlines, and lists every `showClose` override with its reason.
- A notification in the window's corner goes through `useToast` / `usePersistentToast` (`src/ui/Toast.tsx`) or `NoticeCard` (`src/ui/NoticeCard.tsx`); which one to use is in `design/ui-system/notifications.md`. `src/ui/notice.guard.test.ts` rejects an unlisted `position: fixed`, an absolute box in the bottom-right corner, and the notice class names or the Base UI toast outside that layer.
- An in-page shortcut is declared in `src/keymap/registry.ts` and attached with `usePageKeymap`; pass `when: noOverlayOpen` (`src/keymap/overlay.ts`) when it should stay quiet while a dialog or menu is open. An Esc that closes a popover or inline edit goes through `escapeKey(e)` (`src/keymap/escape.ts`), and IME checks live only in `src/keymap/`. `src/keymap/keydown.guard.test.ts` allows a `keydown` listener only in its listed files, one per file.
- The image wall and the subscription wall both build on `src/wall/core/` and share the multi-select rules in `src/ui/selectionModel.ts`; both viewers sit in `src/viewer/ViewerShell.tsx`. `src/wall/core/boundary.test.ts` keeps domain imports and terms out of `wall/core`, so each wall's deliberate difference stays with its caller, for example a subscription saving to a library's 未归类 while a 保存目标 picks a library and a folder.

### Backend

- `kinshoko-core` holds the domain and has no Tauri dependency (`scripts/check-core-dependencies.mjs`); `src-tauri` is the application shell.
- Each `#[tauri::command]` is listed once in `src-tauri/src/command_registry.rs`, which feeds both the handler and the build script's permissions. `src-tauri/build.rs` rejects an unlisted command or a `rename`, and `scripts/check-command-names.mjs` matches the frontend's command names against the list. A fallible command returns `Result<T, CommandError>` with the shell's `CommandError` (`src-tauri/src/command_error.rs`), checked by `src-tauri/build_support/command_errors.rs`.
- Blocking command work runs through a verb in `src-tauri/src/library/verbs.rs` (such as `organize` or `browse`) or through `blocking::command` (`src-tauri/src/blocking.rs`). `src-tauri/clippy.toml` disallows calling `spawn_blocking` directly, and `saved_safe_mode` outside its few entries; an exception is an `#[expect(clippy::disallowed_methods, reason = "…")]` at the call.
- State shared across libraries is taken through `WorkspaceSession` (`crates/kinshoko-core/src/session.rs`) in one order: 切换 → 可见性许可 → 登记表 → 统一标签目录 → 工作区, with no `await` while a lock is held; development builds panic on a wrong order. A safe mode change and the last outward action (send, copy, pin) go through `VisibilityPermit` (such as `commit` or `stream`), which rechecks the generation for the caller. A test in `verbs.rs` allows a hand-written `transition()` around `with_visibility()` only in `with_visible_images` and `restore_application_settings`.
- A core domain module returns its own typed error. Data that carries a failure out (a receipt, status or report) holds an `error_projection::Failure`, projected once with `Failure::project`. `ErrorKind` (`crates/kinshoko-core/src/error_projection/kind.rs`) is the one list of error codes, exported through ts-rs as `src/bindings/CommandError.ts`; after changing it, run `npm run bindings` and commit `src/bindings`, which CI compares. `src-tauri/tests/command_error_guard.rs` keeps `CommandError` out of the whole core crate (`the_core_crate_has_no_command_wrapper`) and keeps error codes out of the domain files listed in `migrated_domain_code_cannot_use_command_rejections_or_error_codes`.

## Where process notes live

- Issues and specs: GitHub Issues for `Yukk1No/kinshoko`, operations in `docs/agents/issue-tracker.md`; triage labels in `docs/agents/triage-labels.md`.
- Before fixing or dispatching something the artist can reach from more than one place: `docs/agents/cross-entry-checklist.md`.
- Domain docs: one root `GLOSSARY.md` and `docs/adr/`, rules in `docs/agents/domain.md`.
- For the Matt Pocock skills release and sync steps, see `docs/agents/matt-pocock-skills.md`.
- Board setup: `docs/agents/board.md`. Impeccable: `docs/agents/impeccable.md`. Drawing an icon `kubai-icons-react/line` lacks: `docs/agents/kubai-icons.md` (icon rules in `design/ui-system/icons.md`).
