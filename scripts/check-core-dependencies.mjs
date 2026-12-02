import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export function tauriDependencies(tree) {
  return [...new Set(tree.split(/\r?\n/).filter((line) => /^tauri(?:-[\w-]+)? v/.test(line)))];
}

function main() {
  const tree = spawnSync(
    "cargo",
    [
      "tree",
      "-p",
      "kinshoko-core",
      "--locked",
      "--all-features",
      "--target",
      "all",
      "--edges",
      "normal,build,dev",
      "--prefix",
      "none",
      "--format",
      "{p}",
      "--color",
      "never",
    ],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" },
  );
  if (tree.stderr) process.stderr.write(tree.stderr);
  if (tree.error) console.error(tree.error.message);
  if (tree.status !== 0) return tree.status ?? 1;

  const forbidden = tauriDependencies(tree.stdout);
  if (forbidden.length === 0) return 0;
  console.error(`kinshoko-core depends on Tauri:\n${forbidden.join("\n")}`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
