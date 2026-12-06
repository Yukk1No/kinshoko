// Translate the Rust types at the IPC boundary. Named DTOs use the existing
// ts-rs export. An unsupported signature must fail generation or typechecking.
export const camel = (name) => name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());

export function fields(list) {
  const items = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < list.length; at++) {
    const ch = list[at];
    if ("<([".includes(ch)) depth++;
    if (">)]".includes(ch)) depth--;
    if (depth < 0) throw new Error(`Unbalanced Rust declaration: ${list}`);
    if (ch === "," && depth === 0) {
      items.push(list.slice(start, at).trim());
      start = at + 1;
    }
  }
  if (depth !== 0) throw new Error(`Unbalanced Rust declaration: ${list}`);
  const last = list.slice(start).trim();
  if (last) items.push(last);
  return items;
}

const primitive = new Map(Object.entries({
  "()": "null", bool: "boolean", String: "string", PathBuf: "string", "&'static str": "string",
  Response: "ArrayBuffer | number[]", "tauri::ipc::Response": "ArrayBuffer | number[]",
  "serde_json::Value": "JsonValue",
}));

export function wireType(rust, named) {
  rust = rust.trim();
  if (rust === "WorkspaceBrowseReply") return `${named("WorkspacePage")} | ArrayBuffer | number[]`;
  if (primitive.has(rust)) {
    if (rust === "serde_json::Value") named("JsonValue");
    return primitive.get(rust);
  }
  if (/^(?:[iu](?:8|16|32|64|size)|f(?:32|64))$/.test(rust)) return "number";
  const array = /^\[(.+);\s*(\d+)\]$/.exec(rust);
  if (array) return `[${Array(Number(array[2])).fill(wireType(array[1], named)).join(", ")}]`;
  const path = /^(?:\w+::)*(\w+)(?:<(.+)>)?$/.exec(rust);
  if (!path) throw new Error(`Unsupported IPC type: ${rust}`);
  const [, name, params] = path;
  if (!params) return named(name);
  const args = fields(params);
  if (args.length === 2 && name === "Result" && /^(?:\w+::)*CommandError$/.test(args[1])) {
    return wireType(args[0], named);
  }
  if (args.length === 1) {
    if (name === "Option") return `${wireType(args[0], named)} | null`;
    if (name === "Vec" || name === "HashSet") return `Array<${wireType(args[0], named)}>`;
    if (name === "Channel") return `${named("Channel")}<${wireType(args[0], named)}>`;
    // These ts-rs exports specialize their error parameter to the wire error.
    if (["LibraryDeletePreview", "LibraryBatchFailure"].includes(name) && args[0] === "CommandError") return named(name);
  }
  throw new Error(`Unsupported generic IPC type: ${rust}`);
}

export function property(field, named, argument = false) {
  const [, name, type] = /^(\w+)\s*:\s*(.+)$/.exec(field) ?? [];
  if (!name) throw new Error(`Unsupported IPC field: ${field}`);
  return `${camel(name)}${argument && type.startsWith("Option<") ? "?" : ""}: ${wireType(type, named)}`;
}
