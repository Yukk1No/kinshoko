// Every external `uses:` in .github/workflows and in the local actions they reach is pinned to a commit
// SHA, and every `cargo install --git` to a --rev SHA with --locked. This reads lines, not a YAML tree:
// a `uses:` written in a form it cannot read is reported instead of skipped.
//
// Usage: node scripts/check-workflow-pins.mjs
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHA_RE = /^[0-9a-f]{40}$/;

function stripYamlComment(value) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && value[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
}

function unquote(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function lineIndent(line) {
  return line.match(/^\s*/)[0].length;
}

// `key: |` or `key: >-`; the first group ends at the key's own column, past any `- `.
const BLOCK_SCALAR_RE = /^(\s*(?:-\s+)*)(["']?)[\w.-]+\2\s*:\s+([|>])(?:[+-]?\d?|\d[+-])\s*(?:#.*)?$/;
const USES_KEY_RE = /(?:^|[\s{,])(?:(["'])uses\1\s*:|uses\s*:(?=\s|$))/;
const USES_LINE_RE = /^\s*(?:-\s+)?uses:\s+(\S+)$/;

function isImmutable(uses) {
  if (uses.startsWith("docker://")) return /@sha256:[0-9a-f]{64}$/.test(uses);
  return SHA_RE.test(uses.slice(uses.lastIndexOf("@") + 1));
}

function scan(filePath, content) {
  const violations = [];
  const localUses = [];
  const lines = content.split(/\r?\n/);

  let block = null;
  let joinedUntil = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // A block scalar holds only lines indented past its key, so the step's next key ends it.
    if (block && line.trim() !== "" && lineIndent(line) <= block.column) block = null;

    if (!block) {
      const code = stripYamlComment(line);
      if (USES_KEY_RE.test(code)) {
        const value = unquote(code.match(USES_LINE_RE)?.[1] ?? "");
        if (value === "" || /^[|>&*!]/.test(value)) {
          violations.push(`${filePath}:${i + 1}: write 'uses: <action>@<sha>' on one line so the pin can be checked`);
        } else if (value.startsWith("./")) {
          localUses.push({ line: i + 1, path: value });
        } else if (!isImmutable(value)) {
          violations.push(
            `${filePath}:${i + 1}: external uses '${value}' must be pinned to a 40-character commit SHA (docker:// to a sha256 digest)`,
          );
        }
      }
      const scalar = line.match(BLOCK_SCALAR_RE);
      if (scalar) block = { column: scalar[1].length, folded: scalar[3] === ">" };
    }

    // Check `cargo install ... --git ...` commands as the shell sees them: joined across
    // bash `\` and PowerShell backtick continuations, and across the lines of a `>` scalar.
    if (i <= joinedUntil || /^\s*#/.test(line) || !/\bcargo\s+install\b/.test(line)) continue;

    let command = line;
    let next = i + 1;
    for (; next < lines.length; next++) {
      const continued = /[\\`]\s*$/.test(command);
      const folded = block?.folded && lines[next].trim() !== "" && lineIndent(lines[next]) > block.column;
      if (!continued && !folded) break;
      command = `${command.replace(/[\\`]\s*$/, "")} ${lines[next].trim()}`;
    }
    joinedUntil = next - 1;

    // Split shell command chains so flags from a subsequent command do not satisfy this one.
    for (const segment of command.split(/&&|\|\||;|\|/)) {
      if (!/\bcargo\s+install\b/.test(segment)) continue;
      if (!/(?:^|\s)--git(?:=|\s|$)/.test(segment)) continue;

      const missing = [];
      if (!/(?:^|\s)--rev(?:=|\s+)[0-9a-f]{40}(?:\s|$)/.test(segment)) missing.push("--rev <40-hex-sha>");
      if (!/(?:^|\s)--locked(?:\s|$)/.test(segment)) missing.push("--locked");
      if (missing.length > 0) {
        violations.push(`${filePath}:${i + 1}: 'cargo install --git' must specify ${missing.join(" and ")}`);
      }
    }
  }

  return { violations, localUses };
}

export function checkWorkflowContent(filePath, content) {
  return scan(filePath, content).violations;
}

function collectWorkflowFiles(rootDir) {
  const files = [];

  const workflowsDir = join(rootDir, ".github", "workflows");
  if (existsSync(workflowsDir)) {
    for (const entry of readdirSync(workflowsDir, { withFileTypes: true })) {
      if (entry.isFile() && /\.(?:yml|yaml)$/.test(entry.name)) {
        files.push(join(workflowsDir, entry.name));
      }
    }
  }

  const actionsDir = join(rootDir, ".github", "actions");
  if (existsSync(actionsDir)) {
    const stack = [actionsDir];
    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && /^action\.(?:yml|yaml)$/.test(entry.name)) {
          files.push(full);
        }
      }
    }
  }

  return files.sort();
}

function localDefinition(rootDir, path) {
  const target = join(rootDir, path);
  const candidates = /\.ya?ml$/.test(path) ? [target] : [join(target, "action.yml"), join(target, "action.yaml")];
  return candidates.find((file) => existsSync(file));
}

export function checkRepoWorkflows(rootDir = ROOT) {
  const violations = [];
  const files = new Set(collectWorkflowFiles(rootDir));
  // A Set also visits what is added while iterating, so local actions that use local actions are followed.
  for (const file of files) {
    const rel = relative(rootDir, file).replaceAll("\\", "/");
    const found = scan(rel, readFileSync(file, "utf8"));
    violations.push(...found.violations);
    for (const { line, path } of found.localUses) {
      const definition = localDefinition(rootDir, path);
      if (definition) files.add(definition);
      else violations.push(`${rel}:${line}: local uses '${path}' has no action.yml in this repository to check`);
    }
  }
  return violations;
}

function main() {
  const violations = checkRepoWorkflows(ROOT);
  if (violations.length === 0) return 0;
  console.error(`Unpinned GitHub Actions or cargo git installs found:\n${violations.join("\n")}`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
