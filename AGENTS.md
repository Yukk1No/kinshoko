# Kinshoko

## Branches

Development trunk is `main`: branch from it and open every PR against it, docs and triage included. Keep `main` releasable: a feature that spans several PRs stays out of sight in the app until its last PR lands. A fix to a shipped version that cannot wait for the next release goes to the maintenance branch `maint/<major>.<minor>` (created from that version's tag when first needed; the 1.0.0 tag predates this branch model, so before `maint/1.0` can release, copy `.github/workflows/` and `scripts/release/` from `main` into it through a PR) and is then merged back into `main`. `integration/v1` is archived; do not branch from or merge into it.

Before publishing a release (beta, rc or final), work through the “每次发布” section of `docs/validation/release-checklist.md` item by item.

Before changing `.github/workflows/`, read `docs/agents/github-actions.md`.

## Checks

To report whether checks pass, use `npm run check` (`--rust` adds the Rust checks; usage at the top of `scripts/check.mjs`). Its exit code covers every step. A test run piped into `tail` or `grep` reports that tool's exit code instead, so read such output only for detail. `--rust` builds the application shell, so the `src-tauri/build.rs` command checks run, but nextest covers `kinshoko-core` only; the shell's `#[test]` guards run in CI or with `cargo nextest run -p kinshoko --locked`.

## Runtime baseline

The frontend runs only in WebView2 on Windows; the baseline is Chromium 131.
Use features within the baseline directly: no fallbacks, vendor prefixes or feature detection. Newer features go behind `@supports` or feature detection and only enhance.
When using modern-web-guidance, judge its fallbacks against this baseline.
Change this number together with `build.target` in `vite.config.ts` and the CI runner image.

## Interface text

Text the artist sees goes into `src/i18n/locales` (Rust-drawn tray, dialog and pin text into `src-tauri/src/ui_text.rs`), and a Rust failure shown in the interface is an error code (`ErrorKind`); Chinese that only reaches logs carries `// 不上界面：<reason>` on the line above its item. The CI job “写死的界面文字” fails on any other Chinese line.

Before writing or reviewing interface copy (text in the app, prototypes, design notes), read `design/ui-system/interface-text-rules.md`: plain, everyday Chinese with neutral verbs.

## Architecture

Each rule names the path new code takes and the scan test that holds it. A file that must stay outside the path goes into that test's allowlist with its reason; delete the entry once the file moves onto the path.

### Frontend

- Backend state reaches the interface through `createBackendMirror` (`src/ipc/backendMirror.ts`) and `useBackendMirror`. A write that succeeded hands the new state to the mirror's `accept`; a failed read is reported once through `useMirrorErrorReport` (`src/ipc/useBackendMirror.ts`). A hand-written boolean guard such as `let alive = true` is allowed only in the files listed in `src/ipc/handwrittenMirror.guard.test.ts`.
- An error shown to the artist goes through `errorText()`, and code branches on an error with `isErrorCode()` (`src/ipc/commandError.ts`), by its code and never its text; `src/ipc/errorTextUsage.test.ts` holds the display side.
- Pages, dialogs and media cards are built on the L1 primitives `PageFrame`, `DialogShell` / `AlertDialog` and `MediaCardFrame`; their rules are under “L1 骨架原语” in `design/ui-system/components.md`. A modal dialog is a `DialogShell` with `purpose` `info`, `form` or `required`, or for a destructive confirmation an `AlertDialog`. `src/ui/l1-primitives.styles.test.ts` rejects Base UI dialog imports, hand-written `k-dialog-x` / `k-dialog-foot`, rewritten header heights and copied card outlines, and lists every `showClose` override with its reason.
- An in-page shortcut is declared in `src/keymap/registry.ts` and attached with `usePageKeymap`; pass `when: noOverlayOpen` (`src/keymap/overlay.ts`) when it should stay quiet while a dialog or menu is open. An Esc that closes a popover or inline edit goes through `escapeKey(e)` (`src/keymap/escape.ts`), and IME checks live only in `src/keymap/`. `src/keymap/keydown.guard.test.ts` allows a `keydown` listener only in its listed files, one per file.
- The image wall and the subscription wall both build on `src/wall/core/` and share the multi-select rules in `src/ui/selectionModel.ts`; both viewers sit in `src/viewer/ViewerShell.tsx`. `src/wall/core/boundary.test.ts` keeps domain imports and terms out of `wall/core`, so each wall's deliberate difference stays with its caller, for example a subscription saving to a library's 未归类 while a 保存目标 picks a library and a folder.

### Backend

- `kinshoko-core` holds the domain and has no Tauri dependency (`scripts/check-core-dependencies.mjs`); `src-tauri` is the application shell.
- Each `#[tauri::command]` is listed once in `src-tauri/src/command_registry.rs`, which feeds both the handler and the build script's permissions. `src-tauri/build.rs` rejects an unlisted command or a `rename`, and `scripts/check-command-names.mjs` matches the frontend's command names against the list. A fallible command returns `Result<T, CommandError>` with the shell's `CommandError` (`src-tauri/src/command_error.rs`), checked by `src-tauri/build_support/command_errors.rs`.
- Blocking command work runs through a verb in `src-tauri/src/library/verbs.rs` (such as `organize` or `browse`) or through `blocking::command` (`src-tauri/src/blocking.rs`). `build.rs` rejects `spawn_blocking` in a command body, aliases included, and the test `spawn_blocking_stays_out_of_commands` allows it only in its listed files.
- State shared across libraries is taken through `WorkspaceSession` (`crates/kinshoko-core/src/session.rs`) in one order: 切换 → 可见性许可 → 登记表 → 统一标签目录 → 工作区, with no `await` while a lock is held; development builds panic on a wrong order. A safe mode change and the last outward action (send, copy, pin) go through `VisibilityPermit` (such as `commit` or `stream`), which rechecks the generation for the caller. The tests in `verbs.rs` keep the retired session wrappers out, take the tag catalog lock through the session, and allow a hand-written `transition()` around `with_visibility()` only in `write_visible` and `restore_application_settings`.
- A core domain module returns its own typed error. Data that carries a failure out (a receipt, status or report) holds an `error_projection::Failure`, projected once with `Failure::project`. `ErrorKind` (`crates/kinshoko-core/src/error_projection/kind.rs`) is the one list of error codes, exported through ts-rs as `src/bindings/CommandError.ts`; after changing it, run `npm run bindings` and commit `src/bindings`, which CI compares. `src-tauri/tests/command_error_guard.rs` keeps `CommandError` out of the whole core crate (`the_core_crate_has_no_command_wrapper`) and keeps error codes out of the domain files listed in `migrated_domain_code_cannot_use_command_rejections_or_error_codes`.

## Agent skills

### Interface design

Use the project-local Impeccable skill for UI design, implementation, review, and refinement. Before these tasks, read `.agents/skills/impeccable/SKILL.md` and follow its relevant playbook. Installation and usage notes are in `docs/agents/impeccable.md`. Before changing the interface, also read `design/ui-system/README.md` and the files its table lists for the task, such as `visual-and-motion.md` for transitions.

Icons come from `kubai-icons-react/line` (rules in `design/ui-system/icons.md`). To draw an icon the library lacks, install and use the Kubai Icons skill as `docs/agents/kubai-icons.md` describes.

### Agent coordination

Agents in this repository, in the cloud and on the maintainer's computer, coordinate through the maintainer's Vercel Board. Before you claim, hand off or report work that other agents or the maintainer track, read `.agents/skills/board/SKILL.md` and use `vercel board` as it describes, passing `--as` with your harness name (`claude`, `codex`). Read, post and queue tasks in the `kinshoko` channel, not `general`. If `vercel board whoami` fails because the CLI is missing or not signed in, say so once and carry on without the board; do not install the CLI or sign in without asking. Setup and update notes are in `docs/agents/board.md`.

### Issue tracker

Track issues and specs in GitHub Issues for `Yukk1No/kinshoko`. Before working with issues, read `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. Before triaging issues, read `docs/agents/triage-labels.md`.

### Domain docs

Use a single root `GLOSSARY.md` and `docs/adr/`. Before exploring the domain or changing code, read `docs/agents/domain.md`.
