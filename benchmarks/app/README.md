# Whole-application budget and backend benchmark

Two measurements of the same revision: how much code and IPC glue the application carries, and how long its common backend paths take on a dense 100,000-image fixture.

## Code and glue budget

```sh
node benchmarks/app/code-budget.mjs           # table
node benchmarks/app/code-budget.mjs --json    # full ledger
node benchmarks/app/code-budget.mjs --check   # exit 1 above a ceiling
```

The script only reads files. It lists tracked files with `git ls-files` (`--untracked` adds new files that are not ignored), skips `node_modules`, `target`, `.git` and `dist`, counts binary files apart, and normalises line endings to LF. Every text file falls into exactly one bucket, the first rule in `classify()` that matches; `totals.exclusive` confirms that the buckets add up to the text total. In Rust production files, inline `#[cfg(test)]` items move to `test_rust`, and files named by `#[cfg(test)] mod x;` are test files. The entry point stays small; scanning lives in `code-budget-scan.mjs` and measurement plus ceilings in `code-budget-measure.mjs` so every source file remains inside the repository's file-size budget.

`glue` counts the code that connects the frontend and the backend: `#[tauri::command]` attributes in `src-tauri/src`, `ErrorKind` variants, generated bindings, hand-written `invoke(` and `listen(` call sites, `createBackendMirror` references, production files importing `lucide-react`, lines in `src/ipc` and `error_projection`, untyped `.on("command")` replies in frontend tests, and entries in guard-test allowlists. `subLedger` gives production and test lines per frontend area.

`--check` compares the guarded metrics with ceilings derived from `BASELINE` in the script. The ceilings are loose; they catch a pull request that quietly grows glue. CI does not run the check yet. When a metric falls for good, lower its baseline in the same pull request.

## Backend benchmark

```sh
cargo run --release --locked -p kinshoko-core --example full_app_perf -- --out <out>/full-app-perf.json
cargo run --release --locked -p kinshoko-core --example full_app_perf -- --quick
```

The example builds two libraries in a temporary folder: 55,000 and 50,000 images with 5,000 byte-identical images in both, 2,000 shared tags with eight model tag facts per image, manual additions and rejections, four content ratings, some manual ratings and notes, pixiv sources with page URLs, and about one image in a thousand whose automatic tagging failed. `--quick` keeps the shape at a tenth of the size. The actual counts are in the output's `fixture` object.

Each operation runs one discarded warm-up round and then the measured rounds, and reports the median, P95, every round, and the last round's output size and count. Filtered pages and text searches are split at the workspace's public seams (`resolve`, `matchSortWindow`, `placeholders`, `confirm`, `serialize`); the SQL match and the sort are not separable without changing the library. `provider_snapshot` and the tag catalog synchronization are measured through public calls, as the doc comment at the top of the example explains.

## Combined report

```sh
node benchmarks/app/app-journey.mjs --rust <out>/full-app-perf.json --out <out>/app-journey.json
node benchmarks/app/app-journey.mjs --print-commands
```

`app-journey.mjs` puts the budget and the backend table side by side. It never starts cargo, a browser or the application; pass result files that were produced beforehand, and other JSON results with `--extra <name>=<file>`. Keep `<out>` outside the checkout.

## Windows Release comparison

Put `[app-perf]` in the PR body when opening it. The opt-in job builds and measures both revisions with `--dense-facts` on one Windows 2022 runner. It copies the same fixture and timing harness into `16f1ad2b`, overlays its small API adapter, and runs it before the exact PR head. The job summary shows the comparison. The `app-perf-report-<sha>` artifact contains that report, both raw measurements and both code ledgers.

The full workload defaults to three measured rounds. Add `--dense-facts` to seed 16 tags and ten rating sources per image. With 105,000 synthetic rows the two fact tables each exceed one million rows. Actual counts by library are in the raw JSON. On three rounds P95 is the slowest sample.

| Slice | What each sample measures |
|---|---|
| Delta snapshot | Change one rating per library outside the timer. Time a warm workspace refresh and a separate fresh workspace on the same state. Check the published statuses match and HEAD applied two patches. |
| Frozen selection | Freeze every distinct image, project its summary, remove and re-add one identity, then exclude a range spanning two pages. The historical revision has no equivalent handle. |
| Media cache pack | Prewarm 64 thumbnails, then read their bytes in a reproducible permuted order. Authorization is outside the timer. Separately derive a 192px thumbnail from identical RGB8 PNG bytes through each revision’s public renderer. |
| Capture BMP | Encode identical opaque 2560×1440 pixels. The historical frozen screen uses fast PNG and HEAD uses BMP. A second fast-PNG row is the same-revision reference. |

```sh
node benchmarks/app/app-journey.mjs --rust after.json --baseline before.json
node benchmarks/app/app-journey.mjs --rust after.json --baseline before-journey.json --out after-journey.json --markdown comparison.md
```

Use raw Rust JSON for a runtime comparison, or the baseline journey JSON to include both tracked-code ledgers. The Markdown reports median, P95, median speedup, latency change and output bytes. The Rust measurements cover backend operations only.
