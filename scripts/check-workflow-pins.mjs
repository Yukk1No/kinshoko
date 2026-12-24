// Every external `uses:` in .github/workflows and in the local actions they reach is pinned to a commit
// SHA, and every `cargo install --git` in a `run:` to a --rev SHA with --locked.
//
// Usage: node scripts/check-workflow-pins.mjs
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHA_RE = /^[0-9a-f]{40}$/;

function isImmutable(uses) {
  if (uses.startsWith("docker://")) return /@sha256:[0-9a-f]{64}$/.test(uses);
  return SHA_RE.test(uses.slice(uses.lastIndexOf("@") + 1));
}

// Comment | continued line | expression or variable | 'text' | "text" | separator | space | other.
const SHELL_TOKEN_RE =
  /(?<=^|[\s;&|(){}])#[^\n]*|[\\`]\r?\n|(\$\{\{[\s\S]*?\}\}|\$\{[^}]*\})|'([^']*)'|"((?:[\\`][\s\S]|[^"\\`])*)"|([\n;&|(){}])|(\s)|([\s\S])/g;

/** Splits a bash or PowerShell script into commands: unquoted words, each with its offset in the script. */
function shellCommands(script) {
  const commands = [[]];
  let word = null;
  for (const match of script.matchAll(SHELL_TOKEN_RE)) {
    const [, expression, single, double, separator, , char] = match;
    const text = expression ?? single ?? double?.replace(/[\\`]([\s\S])/g, "$1") ?? char;
    if (text === undefined) {
      word = null;
      if (separator) commands.push([]);
    } else if (word) {
      word.text += text;
    } else {
      word = { text, offset: match.index };
      commands.at(-1).push(word);
    }
  }
  return commands.filter((words) => words.length > 0);
}

const programName = (text) =>
  text
    .replace(/^.*[\\/]/, "")
    .replace(/\.exe$/i, "")
    .toLowerCase();
const PRINTS = new Set(["echo", "printf", "write-host", "write-output"]);
const SHELLS = new Set(["bash", "sh", "pwsh", "powershell", "cmd", "eval", "iex", "invoke-expression"]);

/** Every `cargo install --git` in a script that is not pinned: where it is, and what it lacks. */
function unpinnedGitInstalls(script) {
  return shellCommands(script).flatMap((words) => {
    const first = programName(words[0].text);
    if (PRINTS.has(first)) return [];
    if (SHELLS.has(first)) {
      // A shell runs its quoted argument as a script of its own.
      const scripts = words.filter(({ text }) => /\s/.test(text));
      return scripts.flatMap(({ text, offset }) => unpinnedGitInstalls(text).map((found) => ({ ...found, offset })));
    }

    const cargo = words.findIndex(({ text }) => programName(text) === "cargo");
    if (cargo === -1) return [];
    const args = words.slice(cargo + 1).map(({ text }) => text);
    if (args.includes("--")) args.length = args.indexOf("--");
    const option = (name) => {
      const at = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
      if (at === -1) return undefined;
      return args[at] === name ? (args[at + 1] ?? "") : args[at].slice(name.length + 1);
    };
    if (!args.includes("install") || option("--git") === undefined) return [];

    const missing = [];
    if (!SHA_RE.test(option("--rev") ?? "")) missing.push("--rev <40-hex-sha>");
    if (!args.includes("--locked")) missing.push("--locked");
    return missing.length > 0 ? [{ offset: words[cargo].offset, missing: missing.join(" and ") }] : [];
  });
}

function scan(filePath, content) {
  const violations = [];
  const localUses = [];
  const lineCounter = new LineCounter();
  const doc = parseDocument(content, { lineCounter });
  const lineAt = (offset) => lineCounter.linePos(offset).line;
  if (doc.errors.length > 0) {
    const [{ pos, message }] = doc.errors;
    violations.push(`${filePath}:${lineAt(pos[0])}: cannot be read as YAML: ${message.split("\n")[0]}`);
    return { violations, localUses };
  }

  const resolve = (node) => (isAlias(node) ? node.resolve(doc) : node);
  const entries = (map) =>
    map.items.map((pair) => ({ pair, key: resolve(pair.key)?.value, value: resolve(pair.value) }));

  const checkUses = ({ pair, value }) => {
    const line = lineAt(pair.key.range[0]);
    const uses = isScalar(value) ? String(value.value) : "";
    if (uses.startsWith("./")) localUses.push({ line, path: uses });
    else if (!isImmutable(uses)) {
      violations.push(
        `${filePath}:${line}: external uses '${uses}' must be pinned to a 40-character commit SHA (docker:// to a sha256 digest)`,
      );
    }
  };

  const checkRun = ({ value }) => {
    if (!isScalar(value) || typeof value.value !== "string") return;
    for (const { offset, missing } of unpinnedGitInstalls(value.value)) {
      // Folding and quoting move offsets but keep the words, so the nth "cargo" is the same one in the file.
      const nth = value.value.slice(0, offset).split("cargo").length - 1;
      const before = content
        .slice(...value.range)
        .split("cargo", nth + 1)
        .join("cargo");
      const line = lineAt(value.range[0] + before.length);
      violations.push(`${filePath}:${line}: 'cargo install --git' must specify ${missing}`);
    }
  };

  // Only a step's or a job's own `uses:` and `run:` count, wherever `steps:` sits in a workflow or action.
  const seen = new Set();
  const visit = (node) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (isSeq(node)) for (const item of node.items) visit(resolve(item));
    if (!isMap(node)) return;
    for (const { key, value } of entries(node)) {
      const units =
        key === "steps" && isSeq(value)
          ? value.items
          : key === "jobs" && isMap(value)
            ? value.items.map((p) => p.value)
            : [];
      for (const unit of new Set(units.map(resolve))) {
        if (!isMap(unit)) continue;
        for (const entry of entries(unit)) {
          if (entry.key === "uses") checkUses(entry);
          if (entry.key === "run") checkRun(entry);
        }
      }
      visit(value);
    }
  };
  visit(doc.contents);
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
