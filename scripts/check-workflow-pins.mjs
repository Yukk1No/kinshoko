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
  const match = line.match(/^(\s*)/);
  return match ? match[1].length : 0;
}

export function checkWorkflowContent(filePath, content) {
  const violations = [];
  const lines = content.split(/\r?\n/);

  let blockScalarIndent = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (blockScalarIndent !== null) {
      if (trimmed !== "" && lineIndent(line) <= blockScalarIndent) {
        blockScalarIndent = null;
      }
    }

    if (blockScalarIndent === null) {
      const blockMatch = line.match(/^(\s*(?:-\s+)?)[\w-]+:\s*[|>][+-]?\d*\s*(?:#.*)?$/);
      if (blockMatch) {
        blockScalarIndent = lineIndent(line);
      } else {
        const usesMatch = line.match(/^\s*(?:-\s+)?uses:\s*(.+)$/);
        if (usesMatch) {
          const rawValue = unquote(stripYamlComment(usesMatch[1]));
          if (rawValue && !rawValue.startsWith("./")) {
            const atIndex = rawValue.lastIndexOf("@");
            const ref = atIndex === -1 ? "" : rawValue.slice(atIndex + 1);
            if (!SHA_RE.test(ref)) {
              violations.push(
                `${filePath}:${i + 1}: external uses '${rawValue}' must be pinned to a 40-character commit SHA`,
              );
            }
          }
        }
      }
    }

    // Check `cargo install ... --git ...` commands (joining backslash line continuations).
    if (/^\s*#/.test(line)) continue;
    if (!/\bcargo\s+install\b/.test(line)) continue;

    const startLine = i + 1;
    let combined = line;
    let j = i;
    while (/\\\s*$/.test(combined) && j + 1 < lines.length) {
      combined = `${combined.replace(/\\\s*$/, " ")}${lines[++j].trim()}`;
    }

    // Split shell command chains so flags from a subsequent command do not satisfy this one.
    const segments = combined.split(/&&|\|\||;|\|/);
    for (const segment of segments) {
      if (!/\bcargo\s+install\b/.test(segment)) continue;
      if (!/(?:^|\s)--git(?:=|\s|$)/.test(segment)) continue;

      const hasRevSha = /(?:^|\s)--rev(?:=|\s+)[0-9a-f]{40}(?:\s|$)/.test(segment);
      const hasLocked = /(?:^|\s)--locked(?:\s|$)/.test(segment);

      if (!hasRevSha || !hasLocked) {
        const missing = [];
        if (!hasRevSha) missing.push("--rev <40-hex-sha>");
        if (!hasLocked) missing.push("--locked");
        violations.push(`${filePath}:${startLine}: 'cargo install --git' must specify ${missing.join(" and ")}`);
      }
    }
  }

  return violations;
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

export function checkRepoWorkflows(rootDir = ROOT) {
  const violations = [];
  for (const file of collectWorkflowFiles(rootDir)) {
    const rel = relative(rootDir, file).replaceAll("\\", "/");
    violations.push(...checkWorkflowContent(rel, readFileSync(file, "utf8")));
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
