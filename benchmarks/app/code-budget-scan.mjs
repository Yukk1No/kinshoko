// Repository scanning and mutually exclusive bucket accounting for code-budget.mjs.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKIP_SEGMENTS = new Set(["node_modules", "target", ".git", "dist"]);
const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|avif|bmp|ico|icns|woff2?|ttf|otf|eot|zip|gz|7z|onnx|bin|pdf|mp4|webm|mov|exe|dll|so|dylib|wasm|sqlite|db)$/i;

/** Ordered bucket rules: the first match wins. `part` names a sub-area inside the bucket. */
export const BUCKETS = [
  "prod_rust_core",
  "prod_rust_tauri",
  "prod_rust_pins",
  "prod_rust_tagger",
  "prod_ts",
  "prod_css",
  "prod_i18n",
  "generated_bindings",
  "test_rust",
  "test_ts",
  "e2e",
  "scripts_and_benchmarks",
  "tools_probes",
  "docs",
  "design",
  "skills_mirrors",
  "data_tables",
  "lockfiles",
  "ci",
  "config_and_root",
  "other",
];

const isTsLike = (p) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(p);
const isJsTest = (p) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) || /\.fixtures?\.[cm]?[jt]sx?$/.test(p);
const isRustTestPath = (p) =>
  /(^|\/)tests\//.test(p) || /(^|\/)tests?\.rs$/.test(p) || /_tests?\.rs$/.test(p);
const srcPart = (p) => {
  const rest = p.slice("src/".length);
  return rest.includes("/") ? rest.slice(0, rest.indexOf("/")) : "(root)";
};

function rustArea(p) {
  if (p.startsWith("crates/kinshoko-core/")) return "prod_rust_core";
  if (p.startsWith("crates/pin-render/") || p.startsWith("crates/pin-shell/")) return "prod_rust_pins";
  if (p.startsWith("src-tauri/src/desktop/pins/")) return "prod_rust_pins";
  if (p.startsWith("src-tauri/")) return "prod_rust_tauri";
  if (p.startsWith("crates/kinshoko-tagger/")) return "prod_rust_tagger";
  return null;
}

/** Bucket and part for one text path, before the inline Rust test split. */
export function classify(path, testFiles = Object.assign(new Set(), { prefixes: new Set() })) {
  const p = path;
  if (p.startsWith(".claude/")) return ["skills_mirrors", ".claude"];
  if (p.startsWith(".agents/")) return ["skills_mirrors", ".agents"];
  if (p.startsWith("src/bindings/")) return ["generated_bindings", "src/bindings"];
  if (p.startsWith("e2e/")) return ["e2e", "e2e"];
  if (p.startsWith(".github/")) return ["ci", ".github"];
  if (p === "Cargo.lock" || p === "package-lock.json" || p.endsWith("/Cargo.lock")) return ["lockfiles", p];
  if (p.startsWith("tools/")) return ["tools_probes", p.split("/").slice(0, 2).join("/")];
  if (/^(crates\/[^/]+|src-tauri)\/tests\//.test(p) && !p.endsWith(".rs")) return ["test_rust", "fixtures"];
  if (p.startsWith("scripts/probe/")) return ["tools_probes", "scripts/probe"];
  if (p.endsWith(".rs")) {
    if (/^crates\/[^/]+\/(examples|benches)\//.test(p)) return ["scripts_and_benchmarks", "rust examples"];
    const area = rustArea(p);
    if (isRustTestPath(p) || testFiles.has(p) || [...testFiles.prefixes].some((d) => p.startsWith(d))) {
      return ["test_rust", area ?? "other"];
    }
    if (area) return [area, p.split("/").slice(0, 2).join("/")];
    return ["other", "rust"];
  }
  if (p.startsWith("src/")) {
    if (isJsTest(p) || p.startsWith("src/test/")) return ["test_ts", `src/${srcPart(p)}`];
    if (p.startsWith("src/i18n/")) return ["prod_i18n", "src/i18n"];
    if (p.endsWith(".css")) return ["prod_css", `src/${srcPart(p)}`];
    if (isTsLike(p)) return ["prod_ts", `src/${srcPart(p)}`];
    return ["other", "src assets"];
  }
  if (isJsTest(p) && (p.startsWith("scripts/") || p.startsWith("benchmarks/"))) {
    return ["test_ts", p.split("/")[0]];
  }
  if (p.startsWith("scripts/") || p.startsWith("benchmarks/")) {
    return ["scripts_and_benchmarks", p.split("/").slice(0, 2).join("/")];
  }
  if (p.startsWith("crates/kinshoko-core/data/")) return ["data_tables", "crates/kinshoko-core/data"];
  // Non-Rust sources compiled into a crate (SQL migrations, embedded scripts, shaders).
  if (/^(crates\/[^/]+|src-tauri)\/src\//.test(p) && rustArea(p)) {
    return [rustArea(p), `embedded ${posix.extname(p) || "file"}`];
  }
  if (p.startsWith("docs/") || /^[^/]+\.md$/.test(p)) return ["docs", p.startsWith("docs/") ? "docs" : "root"];
  if (p.startsWith("design/")) return ["design", p.split("/").slice(0, 2).join("/")];
  if (!p.includes("/") || p.startsWith(".cargo/") || p.startsWith(".githooks/") || p.startsWith("public/")) {
    return ["config_and_root", p.includes("/") ? p.split("/")[0] : "root"];
  }
  if (/^(crates\/[^/]+|src-tauri)\/[^/]+$/.test(p) || p.startsWith("src-tauri/")) {
    return ["config_and_root", "crate manifests and app config"];
  }
  return ["other", p.split("/")[0]];
}

export function listFiles(untracked) {
  const extra = untracked ? ["--others", "--exclude-standard"] : [];
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", ...extra], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = [...new Set(out.split("\0").filter(Boolean))];
    return files.filter((p) => !p.split("/").some((s) => SKIP_SEGMENTS.has(s)) && existsSync(join(ROOT, p))).sort();
  } catch {
    const found = [];
    const walk = (dir) => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        if (SKIP_SEGMENTS.has(entry.name)) continue;
        const rel = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(rel);
        else if (entry.isFile()) found.push(rel);
      }
    };
    walk("");
    return found.sort();
  }
}

export function readText(path) {
  if (BINARY_EXT.test(path)) return { binary: true, bytes: statSync(join(ROOT, path)).size };
  const buffer = readFileSync(join(ROOT, path));
  if (buffer.subarray(0, 8000).includes(0)) return { binary: true, bytes: buffer.length };
  return { binary: false, text: buffer.toString("utf8").replace(/\r\n/g, "\n") };
}

export const lineCount = (text) => (text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
export const byteCount = (text) => Buffer.byteLength(text, "utf8");

/** Index just past the brace that closes the first `{` at or after `from`, skipping strings and comments. */
export function closeBrace(text, from) {
  let depth = 0;
  let opened = false;
  let i = from;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (c === "/" && next === "*") {
      let nest = 1;
      i += 2;
      while (i < text.length && nest > 0) {
        if (text[i] === "/" && text[i + 1] === "*") (nest++, (i += 2));
        else if (text[i] === "*" && text[i + 1] === "/") (nest--, (i += 2));
        else i++;
      }
      continue;
    }
    if (c === "r" && (next === "#" || next === '"') && !/[A-Za-z0-9_]/.test(text[i - 1] ?? "")) {
      const m = /^r(#*)"/.exec(text.slice(i, i + 40));
      if (m) {
        const end = text.indexOf(`"${m[1]}`, i + m[0].length);
        i = end === -1 ? text.length : end + 1 + m[1].length;
        continue;
      }
    }
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    if (c === "'") {
      if (next === "\\") {
        const end = text.indexOf("'", i + 2);
        i = end === -1 ? text.length : end + 1;
        continue;
      }
      if (text[i + 2] === "'") {
        i += 3;
        continue;
      }
      i++;
      continue;
    }
    if (c === "{") (depth++, (opened = true));
    else if (c === "}") {
      depth--;
      if (opened && depth === 0) return i + 1;
    } else if (c === ";" && !opened) return i + 1;
    i++;
  }
  return text.length;
}

/**
 * Split a Rust source into production and `#[cfg(test)]` text, and list `#[cfg(test)] mod x;` targets.
 * Attributes stacked on the gated item move with it.
 */
export function splitRustTests(path, text) {
  const lines = text.split("\n");
  const offsets = [];
  let at = 0;
  for (const line of lines) {
    offsets.push(at);
    at += line.length + 1;
  }
  const testLine = new Array(lines.length).fill(false);
  const modules = [];
  for (let n = 0; n < lines.length; n++) {
    if (lines[n].trim() !== "#[cfg(test)]") continue;
    let item = n + 1;
    let pathAttr = null;
    while (item < lines.length && /^\s*#\[/.test(lines[item])) {
      const m = /^\s*#\[path\s*=\s*"([^"]+)"\]/.exec(lines[item]);
      if (m) pathAttr = m[1];
      item++;
    }
    if (item >= lines.length) break;
    const decl = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/.exec(lines[item]);
    let last = item;
    if (decl) modules.push({ name: decl[1], pathAttr });
    else {
      const end = closeBrace(text, offsets[item]);
      while (last + 1 < lines.length && offsets[last + 1] < end) last++;
    }
    for (let k = n; k <= last; k++) testLine[k] = true;
    n = last;
  }
  const prod = [];
  const test = [];
  let prodBytes = 0;
  let testBytes = 0;
  // The element after a trailing newline is empty and is not a line; byte totals stay exact either way.
  const real = text.endsWith("\n") ? lines.length - 1 : lines.length;
  for (let k = 0; k < real; k++) {
    const bytes = Buffer.byteLength(lines[k], "utf8") + (k < lines.length - 1 ? 1 : 0);
    if (testLine[k]) {
      test.push(lines[k]);
      testBytes += bytes;
    } else {
      prod.push(lines[k]);
      prodBytes += bytes;
    }
  }
  const join = (part) => (part.length === 0 ? "" : `${part.join("\n")}\n`);
  const dir = posix.dirname(path);
  const stem = posix.basename(path, ".rs");
  const base = ["mod", "lib", "main"].includes(stem) ? dir : `${dir}/${stem}`;
  const targets = modules.map(({ name, pathAttr }) =>
    pathAttr
      ? { files: [posix.normalize(`${dir}/${pathAttr}`)], prefix: null }
      : { files: [`${base}/${name}.rs`, `${base}/${name}/mod.rs`], prefix: `${base}/${name}/` },
  );
  return { prod: join(prod), test: join(test), prodBytes, testBytes, targets };
}

export function bucketTemplate() {
  return { files: 0, lines: 0, bytes: 0, parts: {} };
}

export function add(bucket, part, lines, bytes, files = 1) {
  bucket.files += files;
  bucket.lines += lines;
  bucket.bytes += bytes;
  const slot = (bucket.parts[part] ??= { files: 0, lines: 0, bytes: 0 });
  slot.files += files;
  slot.lines += lines;
  slot.bytes += bytes;
}

export const count = (text, re) => (text.match(re) ?? []).length;
