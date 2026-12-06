// Render the exhaustive Rust classification tables, keeping both discriminated
// unions checked against the existing ts-rs types.
export function errorMetadata(source) {
  const lowerFirst = name => name[0].toLowerCase() + name.slice(1);
  function table(kind, extra) {
    const start = new RegExp(`classify!\\(\\w+, ${kind}, \\{`).exec(source);
    if (!start) throw new Error(`No classification for ${kind}`);
    const rows = source.slice(start.index + start[0].length).split("}, {")[0];
    const entries = [];
    const groups = /(\w+)\s+(true|false)\s*=>\s*\[([^\]]+)\],/g;
    if (rows.replace(groups, "").trim()) throw new Error(`Unsupported classification for ${kind}`);
    for (const [, family, retryable, leaves] of rows.matchAll(groups)) {
      for (const leaf of leaves.split(",").map(s => s.trim()).filter(Boolean)) {
        entries.push(`  ${lowerFirst(leaf)}: { family: "${family}", retryable: ${retryable} },`);
      }
    }
    const type = kind === "ErrorKind" ? "CommandError" : kind;
    return `{\n${entries.sort().join("\n")}\n} as const satisfies Record<Exclude<${type}["code"], ${extra}>, ErrorMetadata>`;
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

const leaves = ${table("ErrorKind", '"subscriptionSource" | "downloadRefused"')};
const sources = ${table("SourceError", '"status"')};

function httpMetadata(status: number): ErrorMetadata {
${rules.join("\n")}
}

export function metadata(error: CommandError): ErrorMetadata | undefined {
  if (error.code === "downloadRefused") return httpMetadata(error.status);
  if (error.code === "subscriptionSource") {
    const source = error.reason;
    if (!source) return undefined;
    if (source.code === "status") return httpMetadata(source.status);
    return Object.hasOwn(sources, source.code) ? sources[source.code] : undefined;
  }
  return Object.hasOwn(leaves, error.code) ? leaves[error.code] : undefined;
}
`;
}
