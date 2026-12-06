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
