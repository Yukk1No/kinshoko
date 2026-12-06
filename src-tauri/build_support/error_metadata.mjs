import { camel } from "./command_types.mjs";

// Render the exhaustive Rust classification tables, keeping both discriminated
// unions checked against the existing ts-rs types.
export function errorMetadata(source) {
  const lowerFirst = name => name[0].toLowerCase() + name.slice(1);
  function classifier(kind, type, name, exported = false) {
    const pattern = new RegExp(`classify!\\(\\s*\\w+,\\s*${kind},\\s*\\{([^}]*)\\},\\s*\\{([\\s\\S]*?)\\}\\s*\\)`);
    const [, rows, delegates] = pattern.exec(source) ?? [];
    if (!rows) throw new Error(`No classification for ${kind}`);
    const entries = [];
    const groups = /(\w+)\s+(true|false)\s*=>\s*\[([^\]]+)\],/g;
    if (rows.replace(groups, "").trim()) throw new Error(`Unsupported classification for ${kind}`);
    for (const [, family, retryable, leaves] of rows.matchAll(groups)) {
      for (const leaf of leaves.split(",").map(s => s.trim()).filter(Boolean)) {
        entries.push(`  ${lowerFirst(leaf)}: { family: "${family}", retryable: ${retryable} },`);
      }
    }
    const cases = [];
    const delegated = [];
    for (const arm of delegates.split(",").map(s => s.trim()).filter(Boolean)) {
      const pattern = new RegExp(`^${kind}::(\\w+)\\s*\\{\\s*(\\w+)\\s*\\}\\s*=>\\s*(\\w+)\\(\\*?\\2\\)$`);
      const [, leaf, field, target] = pattern.exec(arm) ?? [];
      if (!leaf) throw new Error(`Unsupported delegated classification: ${arm}`);
      const code = JSON.stringify(lowerFirst(leaf));
      delegated.push(code);
      cases.push(`  if (error.code === ${code}) return ${camel(target)}(error.${camel(field)});`);
    }
    const table = `${name}ByCode`;
    return `const ${table} = {\n${entries.sort().join("\n")}\n} as const satisfies Record<Exclude<${type}["code"], ${delegated.join(" | ") || "never"}>, ErrorMetadata>;

${exported ? "export " : ""}function ${name}(error: ${type}): ErrorMetadata | undefined {
  if (!error) return undefined;
${cases.join("\n")}
  return Object.hasOwn(${table}, error.code) ? ${table}[error.code] : undefined;
}
`;
  }
  const families = /pub enum ErrorFamily\s*\{([^}]+)\}/.exec(source)[1].split(",").map(s => s.trim()).filter(Boolean);
  const http = /http_classes!\(status,\s*\{([^}]+)\}/.exec(source)[1];
  const rules = http.split(",").map(s => s.trim()).filter(Boolean).map(row => {
    const [, lo, hi, family, retryable] = /^(\d+|_)(?:\.\.=(\d+))? => (\w+) (true|false)$/.exec(row);
    const cond = hi ? `status >= ${lo} && status <= ${hi}` : `status === ${lo}`;
    return `  ${lo === "_" ? "" : `if (${cond}) `}return { family: "${family}", retryable: ${retryable} };`;
  });
  return `import type { CommandError } from "../CommandError";
import type { SourceError } from "../SourceError";

export type ErrorFamily = ${families.map(s => JSON.stringify(s)).join(" | ")};
export type ErrorMetadata = { readonly family: ErrorFamily; readonly retryable: boolean };

function httpMetadata(status: number): ErrorMetadata {
${rules.join("\n")}
}

${classifier("SourceError", "SourceError", "sourceMetadata")}
${classifier("ErrorKind", "CommandError", "metadata", true)}`;
}
