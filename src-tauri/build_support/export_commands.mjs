// Also used by the core export_bindings test. Do not read generated DTOs here:
// nextest can run their independent ts-rs export tests in parallel.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { registeredCommands } from "../../scripts/check-command-names.mjs";
import { camel, fields, property, wireType } from "./command_types.mjs";
import { errorMetadata } from "./error_metadata.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const src = join(root, "src-tauri/src");
const out = join(process.argv[2] ?? join(root, "src/bindings"), "commands");
const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const generated = "// Generated from the Rust IPC contract. Do not edit.\n";
mkdirSync(out, { recursive: true });
const write = (name, body) => writeFileSync(join(out, name + ".ts"), generated + body);
const pascal = (word) => word[0].toUpperCase() + word.slice(1);
const registry = read(join(src, "command_registry.rs"));
const plugins = new Map();
for (const plugin of ["app", "library", "desktop"]) {
  for (const name of registeredCommands(registry, plugin)) {
    if (plugins.has(name)) throw new Error(`Duplicate registered command: ${name}`);
    plugins.set(name, plugin);
  }
}

// Group by implementation module. Future modules get their own file by default.
function domain(path) {
  const parts = path.replace(/\.rs$/, "").split("/");
  const [area, module] = parts;
  if (area === "library") {
    if (["search_commands", "registry_commands"].includes(module)) return "library";
    if (["import_commands", "import_preview", "save_destination"].includes(module)) return "imports";
    if (["approx", "groups", "names", "name_migration", "portable", "tag_commands"].includes(module)) return "tags";
    if (module === "source_actions") return "workspace";
    return camel(module.replace(/_commands$/, ""));
  }
  if (area === "desktop") {
    if (["groups", "group_trash", "desk_commands"].includes(module)) return "groups";
    return ["image_actions", "history_commands", "collect_commands", "move_commands", "mod"].includes(module) ? "desktop" : camel(module);
  }
  return ["commands", "file_drop", "run_log"].includes(area) ? "app" : camel(area);
}

// Local wire DTOs without a ts-rs export. Read their fields/variants from the
// declarations as well, including structs private to the shell.
const local = {
  DoubleClick: "src-tauri/src/commands.rs",
  RepinAll: "src-tauri/src/desktop/desk_commands.rs",
  PruneReceipt: "src-tauri/src/desktop/desk_commands.rs",
  SplitOff: "src-tauri/src/desktop/desk_commands.rs",
  StartupStep: "src-tauri/src/run_log.rs",
  Level: "crates/kinshoko-core/src/diagnostics/log_event.rs",
};

const domains = new Map();
const seen = new Set();
for (const entry of readdirSync(src, { recursive: true }).sort()) {
  if (!entry.endsWith(".rs")) continue;
  const path = entry.split(sep).join("/");
  const source = read(join(src, entry)).replace(/^\s*\/\/.*$/gm, "");
  for (const attr of source.matchAll(/^\s*#\[tauri::command([^\]]*)\]/gm)) {
    if (attr[1]) throw new Error(`Unsupported command attribute in ${path}: ${attr[1]}`);
    const tail = source.slice(attr.index + attr[0].length);
    const signature = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)(?:<[^>{}]*>)?\s*\(([^{}]*?)\)\s*(?:->\s*([^{}]+?))?\s*\{/.exec(tail);
    if (!signature) throw new Error(`Unsupported command signature in ${path}: ${tail.slice(0, 100)}`);
    const [, name, args, result] = signature;
    const plugin = plugins.get(name);
    if (!plugin || seen.has(name)) throw new Error(`Missing or duplicate registry entry: ${path}::${name}`);
    seen.add(name);
    const key = domain(path);
    if (!domains.has(key)) domains.set(key, { plugin, imports: new Set(), commands: [] });
    const group = domains.get(key);
    if (group.plugin !== plugin) throw new Error(`Domain ${key} spans two ACL plugins`);
    const named = (type) => { group.imports.add(type); return type; };
    const visible = fields(args.replace(/\s+/g, " ")).filter(field =>
      !/^\w+\s*:\s*(?:tauri::)?(?:AppHandle|State|Window|WebviewWindow)(?:<.*>)?$/.test(field));
    let input;
    if (visible.length === 1 && /^\w+\s*:\s*tauri::ipc::Request<'_>$/.test(visible[0])) {
      input = "ArrayBuffer | Uint8Array";
    } else {
      input = visible.length ? `{ ${visible.map(field => property(field, named, true)).join("; ")} }` : named("NoArgs");
    }
    group.commands.push({ name, input, reply: wireType((result ?? "()").replace(/\s+/g, " "), named) });
  }
}
for (const name of plugins.keys()) if (!seen.has(name)) throw new Error(`No command signature for ${name}`);

function importType(name) {
  const from = name in local ? "./shellTypes" : name === "Channel" ? "@tauri-apps/api/core"
    : ["JsonValue", "NoArgs"].includes(name) ? "./client" : `../${name}`;
  return `import type { ${name} } from "${from}";\n`;
}

const shellImports = new Set();
const shellTypes = Object.entries(local).map(([name, path]) => {
  const source = read(join(root, path)).replace(/^\s*\/\/.*$/gm, "");
  const pattern = new RegExp(`#\\[serde\\(rename_all = "(camelCase|lowercase)"\\)\\]\\s*pub (struct|enum) ${name}\\s*\\{([^{}]*)\\}`);
  const match = pattern.exec(source);
  if (!match) throw new Error(`Unsupported shell DTO: ${path}::${name}`);
  const members = fields(match[3]);
  const named = (type) => { shellImports.add(type); return type; };
  if (match[2] === "struct" && match[1] === "camelCase") {
    return `export type ${name} = { ${members.map(f => property(f, named)).join("; ")} };\n`;
  }
  if (match[2] !== "enum" || members.some(m => !/^\w+$/.test(m))) throw new Error(`Unsupported serde shape for ${name}`);
  const values = members.map(m => JSON.stringify(match[1] === "lowercase" ? m.toLowerCase() : m[0].toLowerCase() + m.slice(1)));
  return `export type ${name} = ${values.join(" | ")};\n`;
});
write("shellTypes", [...shellImports].sort().map(importType).join("") + "\n" + shellTypes.join(""));
write("client", read(join(here, "command_client.ts.in")));
write("errorMetadata", errorMetadata(read(join(root, "crates/kinshoko-core/src/error_projection/family.rs"))));

const keys = [...domains.keys()].sort();
for (const key of keys) {
  const { imports, commands, plugin } = domains.get(key);
  commands.sort((a, b) => a.name < b.name ? -1 : 1);
  const map = pascal(key) + "Commands";
  const rows = commands.map(c => `  ${c.name}: Command<"${plugin}", ${c.input}, ${c.reply}>;\n`);
  const calls = commands.map(c => `  ${camel(c.name)}: call("${c.name}"),\n`);
  write(key, `import { bind, type Command } from "./client";\n` + [...imports].sort().map(importType).join("") +
    `\nexport type ${map} = {\n${rows.join("")}};\n\nconst call = bind<${map}>("${plugin}");\nexport const ${key} = {\n${calls.join("")}};\n`);
}
write("index", keys.map(k => `import { ${k}, type ${pascal(k)}Commands } from "./${k}";\n`).join("") +
  `\nexport type CommandMap =\n  ${keys.map(k => pascal(k) + "Commands").join(" &\n  ")};\n\nexport const commands = { ${keys.join(", ")} };\n`);
