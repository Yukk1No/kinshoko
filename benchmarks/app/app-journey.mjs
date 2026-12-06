#!/usr/bin/env node
// Two-axis application report (#147 S6): code and glue budget next to backend runtime.
// It only reads files and measures the source tree. It never starts cargo, a browser or the application;
// produce the runtime inputs first with the commands from --print-commands, on a machine set aside for it.
//
//   node benchmarks/app/app-journey.mjs [--rust <full_app_perf.json>] [--extra <name>=<file.json> ...] [--out <file>]
//   node benchmarks/app/app-journey.mjs --print-commands
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { check, measure } from "./code-budget.mjs";
import { compare, markdown } from "./comparison.mjs";

// <out> is any folder outside the checkout, so results never show up as repository files.
const COMMANDS = [
  "cargo run --release --locked -p kinshoko-core --example full_app_perf -- --out <out>/full-app-perf.json",
  "cargo run --release --locked -p kinshoko-core --example full_app_perf -- --quick --out <out>/full-app-perf-quick.json",
  "node benchmarks/app/app-journey.mjs --rust <out>/full-app-perf.json --out <out>/app-journey.json",
  "node benchmarks/app/app-journey.mjs --rust <out>/after.json --baseline <out>/before-journey.json --markdown <out>/comparison.md",
];

const RUST_SCHEMA = "kinshoko.full-app-perf/v1";

function parseArgs(argv) {
  const options = { rust: null, baseline: null, markdown: null, extra: [], out: null, printCommands: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    if (arg === "--rust") options.rust = value();
    else if (arg === "--baseline") options.baseline = value();
    else if (arg === "--markdown") options.markdown = value();
    else if (arg === "--extra") {
      const [name, ...file] = value().split("=");
      if (!name || file.length === 0) throw new Error("--extra takes <name>=<file.json>");
      options.extra.push({ name, file: file.join("=") });
    } else if (arg === "--out") options.out = value();
    else if (arg === "--print-commands") options.printCommands = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** One row per backend operation: the measured median and P95 plus the phase medians. */
export function runtimeTable(rust) {
  if (rust.schema !== RUST_SCHEMA) throw new Error(`expected ${RUST_SCHEMA}, got ${rust.schema}`);
  return {
    mode: rust.mode,
    denseFacts: rust.denseFacts ?? false,
    roundsMeasured: rust.roundsMeasured,
    fixture: {
      imageRows: rust.fixture?.imageRows,
      uniqueImages: rust.fixture?.uniqueImages,
      crossLibraryDuplicates: rust.fixture?.crossLibraryDuplicates,
      tagVocabularyPerLibrary: rust.fixture?.tagVocabularyPerLibrary,
      subscriptions: rust.fixture?.subscriptions,
      libraries: rust.fixture?.libraries,
    },
    operations: Object.fromEntries(
      rust.operations.map((op) => [
        op.op,
        {
          note: op.note,
          medianMs: op.stats?.medianMs ?? null,
          p95Ms: op.stats?.p95Ms ?? null,
          warmupMs: op.warmupMs,
          outputBytes: op.outputBytes,
          outputCount: op.outputCount,
          phaseMedianMs: Object.fromEntries(Object.entries(op.phases ?? {}).map(([k, v]) => [k, v?.medianMs ?? null])),
        },
      ]),
    ),
  };
}

export function report(options) {
  const ledger = measure();
  const verdict = check(ledger);
  const buckets = Object.fromEntries(
    Object.entries(ledger.buckets).map(([name, b]) => [name, { files: b.files, lines: b.lines, bytes: b.bytes }]),
  );
  const journey = {
    schema: "kinshoko.app-journey/v1",
    commit: ledger.commit,
    code: {
      exclusive: ledger.totals.exclusive,
      text: ledger.totals.text,
      buckets,
      glue: ledger.glue,
      subLedger: ledger.subLedger.highlighted,
      errorProjection: ledger.subLedger.errorProjection,
      budget: { ok: verdict.ok, violations: verdict.violations },
    },
    runtime: options.rust ? runtimeTable(readJson(options.rust)) : null,
    extra: Object.fromEntries(options.extra.map(({ name, file }) => [name, readJson(file)])),
    inputs: { rust: options.rust, extra: options.extra },
  };
  if (options.baseline) {
    if (!journey.runtime) throw new Error("--baseline needs --rust <after.json>");
    const input = readJson(options.baseline);
    const before = input.schema === RUST_SCHEMA ? { runtime: runtimeTable(input) } : input;
    journey.comparison = compare(before, journey);
    journey.inputs.baseline = options.baseline;
  }
  return journey;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const options = parseArgs(process.argv.slice(2));
  if (options.printCommands) {
    for (const command of COMMANDS) console.log(command);
  } else {
    const journey = report(options);
    const text = JSON.stringify(journey, null, 2);
    if (options.out) writeFileSync(options.out, `${text}\n`);
    if (options.markdown) writeFileSync(options.markdown, markdown(journey));
    console.log(options.baseline && !options.out ? markdown(journey) : text);
  }
}
