// Measurement, glue metrics and budget ceilings for code-budget.mjs.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, posix } from "node:path";

import {
  BUCKETS,
  ROOT,
  add,
  bucketTemplate,
  byteCount,
  classify,
  closeBrace,
  count,
  lineCount,
  listFiles,
  readText,
  splitRustTests,
} from "./code-budget-scan.mjs";

/** Top-level elements of a bracketed literal body, ignoring comments and string contents. */
function topLevelEntries(body) {
  let depth = 0;
  let entries = 0;
  let expecting = true;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "/" && body[i + 1] === "/") {
      const end = body.indexOf("\n", i);
      i = end === -1 ? body.length : end;
      continue;
    }
    if (/\s/.test(c)) continue;
    if (depth === 0 && c === ",") {
      expecting = true;
      continue;
    }
    if (depth === 0 && expecting) {
      entries++;
      expecting = false;
    }
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < body.length && body[i] !== c) i += body[i] === "\\" ? 2 : 1;
    } else if ("[{(".includes(c)) depth++;
    else if ("]})".includes(c)) depth--;
  }
  return entries;
}

/**
 * Allowlists in guard tests that let named files off a rule: `const X_ALLOWLIST = new Set([...])`,
 * `let allowed = [...]`, `KEYDOWN_LISTENERS = new Map([...])`. Counts top-level entries.
 */
function allowlists(path, text) {
  const found = [];
  const decl =
    /\b(?:const|let|static)\s+(?:mut\s+)?([A-Za-z_]*(?:ALLOW|Allow|allow|EXEMPT|Exempt|exempt)[A-Za-z_]*|KEYDOWN_LISTENERS)\b[^=;\n]*=\s*/g;
  for (const m of text.matchAll(decl)) {
    const rest = text.slice(m.index + m[0].length);
    const head = /^(?:new\s+(?:Set|Map)(?:<[^>]*>)?\(\s*|&|vec!)?([[{])/.exec(rest);
    if (!head) continue;
    const open = m.index + m[0].length + head[0].length - 1;
    const close = head[1] === "[" ? "]" : "}";
    let depth = 0;
    let end = open;
    for (; end < text.length; end++) {
      if (text[end] === head[1]) depth++;
      else if (text[end] === close && --depth === 0) break;
    }
    found.push({ list: `${path}:${m[1]}`, entries: topLevelEntries(text.slice(open + 1, end)) });
  }
  return found;
}

const INVOKE = /\binvoke\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*\(/g;
const LISTEN = /\blisten\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*\(/g;
const HIGHLIGHT = ["wall", "pixiv", "library", "viewer", "workspace", "ipc"];

export function measure({ untracked = false } = {}) {
  const files = listFiles(untracked);
  const texts = new Map();
  const buckets = Object.fromEntries(BUCKETS.map((name) => [name, bucketTemplate()]));
  const binary = { files: 0, bytes: 0, byExtension: {} };
  for (const path of files) {
    const read = readText(path);
    if (read.binary) {
      binary.files++;
      binary.bytes += read.bytes;
      const ext = posix.extname(path).toLowerCase() || "(none)";
      binary.byExtension[ext] = (binary.byExtension[ext] ?? 0) + 1;
    } else texts.set(path, read.text);
  }

  // Pass 1: Rust files named by `#[cfg(test)] mod x;` are test files, with their submodule folders.
  const testFiles = new Set();
  testFiles.prefixes = new Set();
  const splits = new Map();
  for (const [path, text] of texts) {
    if (!path.endsWith(".rs")) continue;
    const split = splitRustTests(path, text);
    splits.set(path, split);
    for (const target of split.targets) {
      for (const file of target.files) if (texts.has(file)) testFiles.add(file);
      if (target.prefix) testFiles.prefixes.add(target.prefix);
    }
  }

  // Pass 2: bucket every text file once; Rust production files give their inline tests to test_rust.
  const prodText = new Map();
  let inlineTestBlocksLines = 0;
  for (const [path, text] of texts) {
    const [bucket, part] = classify(path, testFiles);
    if (bucket.startsWith("prod_rust") && path.endsWith(".rs")) {
      const split = splits.get(path);
      add(buckets[bucket], part, lineCount(split.prod), split.prodBytes);
      if (split.test) {
        const lines = lineCount(split.test);
        inlineTestBlocksLines += lines;
        add(buckets.test_rust, `${bucket} inline #[cfg(test)]`, lines, split.testBytes, 0);
      }
      prodText.set(path, split.prod);
    } else {
      add(buckets[bucket], part, lineCount(text), byteCount(text));
      if (bucket.startsWith("prod_")) prodText.set(path, text);
    }
  }

  const bucketOf = (path) => classify(path, testFiles)[0];
  const prodTs = [...texts.keys()].filter((p) => bucketOf(p) === "prod_ts");
  const testTs = [...texts.keys()].filter((p) => bucketOf(p) === "test_ts" && p.startsWith("src/"));
  const sumOver = (paths, re) => paths.reduce((n, p) => n + count(texts.get(p), re), 0);
  const filesWith = (paths, re) => paths.filter((p) => re.test(texts.get(p))).length;

  // Sub-ledger: production and test lines per frontend area, plus error_projection on the Rust side.
  const areas = {};
  for (const [part, slot] of Object.entries(buckets.prod_ts.parts)) {
    areas[part] = { prodLines: slot.lines, prodFiles: slot.files, testLines: 0, testFiles: 0 };
  }
  for (const [part, slot] of Object.entries(buckets.test_ts.parts)) {
    if (!part.startsWith("src/")) continue;
    areas[part] ??= { prodLines: 0, prodFiles: 0, testLines: 0, testFiles: 0 };
    areas[part].testLines = slot.lines;
    areas[part].testFiles = slot.files;
  }
  const errorProjection = { prodLines: 0, prodFiles: 0, testLines: 0, testFiles: 0 };
  for (const [path, split] of splits) {
    if (!path.startsWith("crates/kinshoko-core/src/error_projection/")) continue;
    if (bucketOf(path) === "test_rust") {
      errorProjection.testLines += lineCount(texts.get(path));
      errorProjection.testFiles++;
    } else {
      errorProjection.prodLines += lineCount(split.prod);
      errorProjection.prodFiles++;
      errorProjection.testLines += lineCount(split.test);
    }
  }

  // build.rs quotes the attribute in its own checks; only application sources count.
  const tauriProd = [...prodText.keys()].filter((p) => p.startsWith("src-tauri/src/") && p.endsWith(".rs"));
  const kind = texts.get("crates/kinshoko-core/src/error_projection/kind.rs") ?? "";
  const bindings = [...texts.keys()].filter((p) => p.startsWith("src/bindings/") && p.endsWith(".ts"));
  const guardLists = [...texts.keys()]
    .filter((p) => ["test_ts", "test_rust"].includes(bucketOf(p)) || splits.get(p)?.test)
    .flatMap((p) => allowlists(p, bucketOf(p).startsWith("test") ? texts.get(p) : splits.get(p).test));
  const mirrorDefinition = "src/ipc/backendMirror.ts";

  const glue = {
    tauriCommands: tauriProd.reduce((n, p) => n + count(prodText.get(p), /^\s*#\[tauri::command\b/gm), 0),
    errorKindVariants: errorKindVariants(kind),
    bindings: {
      files: bindings.length,
      lines: bindings.reduce((n, p) => n + lineCount(texts.get(p)), 0),
    },
    createBackendMirror: {
      files: filesWith(
        prodTs.filter((p) => p !== mirrorDefinition),
        /\bcreateBackendMirror\b/,
      ),
      references: sumOver(
        prodTs.filter((p) => p !== mirrorDefinition),
        /\bcreateBackendMirror\b/g,
      ),
    },
    useBackendMirrorReferences: sumOver(prodTs, /\buseBackendMirror\b/g),
    lucideReactProdFiles: filesWith(prodTs, /from\s+["']lucide-react["']/),
    invokeCallSites: sumOver(prodTs, INVOKE),
    listenCallSites: sumOver(prodTs, LISTEN),
    ipcProdLines: buckets.prod_ts.parts["src/ipc"]?.lines ?? 0,
    errorProjectionProdLines: errorProjection.prodLines,
    testUntypedBackendOn: sumOver(testTs, /\.on\(\s*["'`]/g),
    testFakeBackendCalls: sumOver(testTs, /\bfakeBackend\s*\(/g),
    guardAllowlistEntries: guardLists.reduce((n, l) => n + l.entries, 0),
    cssBytes: buckets.prod_css.bytes,
    i18nBytes: buckets.prod_i18n.bytes,
  };

  const textTotals = { files: texts.size, lines: 0, bytes: 0 };
  for (const text of texts.values()) {
    textTotals.lines += lineCount(text);
    textTotals.bytes += byteCount(text);
  }
  const summed = Object.values(buckets).reduce(
    (s, b) => ({ files: s.files + b.files, lines: s.lines + b.lines, bytes: s.bytes + b.bytes }),
    { files: 0, lines: 0, bytes: 0 },
  );
  const exclusive =
    summed.files === textTotals.files && summed.lines === textTotals.lines && summed.bytes === textTotals.bytes;

  return {
    schema: "kinshoko.code-budget/v1",
    commit: gitHead(),
    totals: { text: textTotals, binary, bucketSum: summed, exclusive, inlineRustTestLines: inlineTestBlocksLines },
    buckets,
    glue,
    subLedger: {
      highlighted: Object.fromEntries(HIGHLIGHT.map((a) => [`src/${a}`, areas[`src/${a}`] ?? null])),
      errorProjection,
      allFrontendAreas: areas,
    },
    allowlists: guardLists,
    dist: distSizes(),
  };
}

function errorKindVariants(text) {
  const start = text.indexOf("pub enum ErrorKind");
  if (start === -1) return null;
  const open = text.indexOf("{", start);
  const body = text.slice(open + 1, closeBrace(text, open) - 1);
  let depth = 0;
  let variants = 0;
  for (const raw of body.split("\n")) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (depth === 0 && /^[A-Z][A-Za-z0-9]*\s*(?:[,{(]|$)/.test(line)) variants++;
    for (const c of line) {
      if (c === "{" || c === "(") depth++;
      else if (c === "}" || c === ")") depth--;
    }
  }
  return variants;
}

function gitHead() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

/** Built asset sizes when a `dist/` from `vite build` is present; null otherwise. Never builds. */
function distSizes() {
  const dir = join(ROOT, "dist");
  if (!existsSync(dir)) return null;
  const sizes = {};
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const ext = posix.extname(entry.name) || "(none)";
        sizes[ext] = (sizes[ext] ?? 0) + statSync(full).size;
      }
    }
  };
  walk(dir);
  return sizes;
}

// Baseline measured on main at 3b63cee0. Ceilings stay loose on purpose:
// they stop a pull request from quietly growing glue, not ordinary feature work. Lower a ceiling when a
// metric falls for good; raise it only in a pull request that says why.
export const BASELINE = {
  tauriCommands: 213,
  errorKindVariants: 330,
  bindingsFiles: 302,
  bindingsLines: 4119,
  invokeCallSites: 211,
  listenCallSites: 21,
  ipcProdLines: 2229,
  errorProjectionProdLines: 1940,
  lucideReactProdFiles: 66,
  testUntypedBackendOn: 123,
  guardAllowlistEntries: 186,
  prodTsLines: 50623,
  prodRustCoreLines: 54216,
  prodRustTauriLines: 13859,
  cssBytes: 284581,
  i18nBytes: 219545,
};

const COUNT_SLACK = (n) => Math.max(Math.ceil(n * 1.05), n + 5);
const SIZE_SLACK = (n) => Math.ceil(n * 1.1);

export function ceilings(baseline = BASELINE) {
  return {
    tauriCommands: COUNT_SLACK(baseline.tauriCommands),
    errorKindVariants: COUNT_SLACK(baseline.errorKindVariants),
    bindingsFiles: COUNT_SLACK(baseline.bindingsFiles),
    bindingsLines: SIZE_SLACK(baseline.bindingsLines),
    invokeCallSites: COUNT_SLACK(baseline.invokeCallSites),
    listenCallSites: COUNT_SLACK(baseline.listenCallSites),
    ipcProdLines: SIZE_SLACK(baseline.ipcProdLines),
    errorProjectionProdLines: SIZE_SLACK(baseline.errorProjectionProdLines),
    // Migration only removes lucide imports; no slack above the baseline.
    lucideReactProdFiles: baseline.lucideReactProdFiles,
    testUntypedBackendOn: SIZE_SLACK(baseline.testUntypedBackendOn),
    guardAllowlistEntries: COUNT_SLACK(baseline.guardAllowlistEntries),
    prodTsLines: SIZE_SLACK(baseline.prodTsLines),
    prodRustCoreLines: SIZE_SLACK(baseline.prodRustCoreLines),
    prodRustTauriLines: SIZE_SLACK(baseline.prodRustTauriLines),
    cssBytes: SIZE_SLACK(baseline.cssBytes),
    i18nBytes: SIZE_SLACK(baseline.i18nBytes),
  };
}

export function guarded(ledger) {
  const { glue, buckets } = ledger;
  return {
    tauriCommands: glue.tauriCommands,
    errorKindVariants: glue.errorKindVariants,
    bindingsFiles: glue.bindings.files,
    bindingsLines: glue.bindings.lines,
    invokeCallSites: glue.invokeCallSites,
    listenCallSites: glue.listenCallSites,
    ipcProdLines: glue.ipcProdLines,
    errorProjectionProdLines: glue.errorProjectionProdLines,
    lucideReactProdFiles: glue.lucideReactProdFiles,
    testUntypedBackendOn: glue.testUntypedBackendOn,
    guardAllowlistEntries: glue.guardAllowlistEntries,
    prodTsLines: buckets.prod_ts.lines,
    prodRustCoreLines: buckets.prod_rust_core.lines,
    prodRustTauriLines: buckets.prod_rust_tauri.lines,
    cssBytes: glue.cssBytes,
    i18nBytes: glue.i18nBytes,
  };
}

export function check(ledger) {
  const limits = ceilings();
  const now = guarded(ledger);
  const violations = Object.entries(now)
    .filter(([key, value]) => value != null && value > limits[key])
    .map(([key, value]) => ({ metric: key, value, ceiling: limits[key], baseline: BASELINE[key] }));
  if (!ledger.totals.exclusive) {
    violations.push({ metric: "bucketsExclusive", value: ledger.totals.bucketSum, ceiling: ledger.totals.text });
  }
  return { ok: violations.length === 0, guarded: now, ceilings: limits, violations };
}
