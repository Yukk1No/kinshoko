#!/usr/bin/env node
// Code and glue budget ledger for the whole repository (#147 S6). Static only: it reads files, never builds.
//
//   node benchmarks/app/code-budget.mjs            human summary
//   node benchmarks/app/code-budget.mjs --json     full ledger as JSON
//   node benchmarks/app/code-budget.mjs --check    exit 1 when a guarded metric exceeds its ceiling
//
// Files come from `git ls-files` (tracked files; add --untracked for new files not yet added, which
// --json and --check both honour); without git the tree is walked. The scanner keeps every text file in
// exactly one bucket; inline Rust #[cfg(test)] items move to test_rust without being billed twice.
import { pathToFileURL } from "node:url";

import { check, measure } from "./code-budget-measure.mjs";

export { BUCKETS, classify, splitRustTests } from "./code-budget-scan.mjs";
export { BASELINE, ceilings, check, guarded, measure } from "./code-budget-measure.mjs";

function printSummary(ledger, verdict) {
  const rows = Object.entries(ledger.buckets).filter(([, b]) => b.files || b.lines);
  const width = Math.max(...rows.map(([name]) => name.length));
  console.log(`commit ${ledger.commit ?? "(no git)"}`);
  console.log(`${"bucket".padEnd(width)}  ${"files".padStart(6)}  ${"lines".padStart(9)}  ${"bytes".padStart(11)}`);
  for (const [name, b] of rows) {
    console.log(
      `${name.padEnd(width)}  ${String(b.files).padStart(6)}  ${String(b.lines).padStart(9)}  ${String(b.bytes).padStart(11)}`,
    );
  }
  const t = ledger.totals;
  console.log(`text total ${t.text.files} files, ${t.text.lines} lines; exclusive=${t.exclusive}`);
  console.log(`binary ${t.binary.files} files, ${t.binary.bytes} bytes (not in buckets)`);
  console.log("glue:");
  for (const [key, value] of Object.entries(verdict.guarded)) {
    console.log(`  ${key.padEnd(26)} ${String(value).padStart(9)}  ceiling ${verdict.ceilings[key]}`);
  }
  for (const v of verdict.violations) console.log(`OVER ${v.metric}: ${JSON.stringify(v.value)} > ${JSON.stringify(v.ceiling)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = new Set(process.argv.slice(2));
  const ledger = measure({ untracked: args.has("--untracked") });
  const verdict = check(ledger);
  if (args.has("--json")) console.log(JSON.stringify({ ...ledger, check: verdict }, null, 2));
  else printSummary(ledger, verdict);
  if (args.has("--check") && !verdict.ok) process.exitCode = 1;
}
