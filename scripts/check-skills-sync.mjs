#!/usr/bin/env node
// Codex 读 .agents/skills/，Claude Code 读 .claude/skills/。两边是同一份技能的复制（Windows 检出不用符号链接），
// 更新一边时另一边要一起换，见 docs/agents/board.md。这里只比 git 跟踪的文件，本机按 .gitignore 装的技能
// （如 kubai-icons）与生成物不算。
//
//   node scripts/check-skills-sync.mjs    两边不一致时列出差异并以 1 退出
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SIDES = Object.freeze([".agents/skills", ".claude/skills"]);
const SYMLINK_MODE = "120000";

/** 一边 git 跟踪的文件：相对技能目录的路径 → 文件模式。 */
function tracked(root, side) {
  const out = execFileSync("git", ["ls-files", "-s", "-z", "--", side], { cwd: root, encoding: "utf8" });
  const entries = new Map();
  for (const line of out.split("\0")) {
    if (!line) continue;
    const [meta, path] = line.split("\t");
    entries.set(path.slice(side.length + 1), meta.split(" ")[0]);
  }
  return entries;
}

/** 两份技能目录的差异，每条一句；一致时为空。 */
export function skillDrift(root) {
  const [left, right] = SIDES.map((side) => tracked(root, side));
  const problems = [];
  if (left.size === 0 || right.size === 0) problems.push(`${SIDES.join(" 或 ")} 没有跟踪的文件`);
  for (const [side, entries] of [
    [SIDES[0], left],
    [SIDES[1], right],
  ]) {
    for (const [file, mode] of entries) {
      if (mode === SYMLINK_MODE) problems.push(`${side}/${file}: 是符号链接，要换成复制的文件`);
    }
  }
  const files = [...new Set([...left.keys(), ...right.keys()])].sort();
  for (const file of files) {
    if (!left.has(file)) {
      problems.push(`${file}: 只在 ${SIDES[1]}`);
      continue;
    }
    if (!right.has(file)) {
      problems.push(`${file}: 只在 ${SIDES[0]}`);
      continue;
    }
    if (left.get(file) === SYMLINK_MODE || right.get(file) === SYMLINK_MODE) continue;
    if (left.get(file) !== right.get(file)) problems.push(`${file}: 两边文件模式不同`);
    const [a, b] = SIDES.map((side) => join(root, side, file));
    if (lstatSync(a).isSymbolicLink() || lstatSync(b).isSymbolicLink()) {
      problems.push(`${file}: 检出的是符号链接，要换成复制的文件`);
    } else if (!readFileSync(a).equals(readFileSync(b))) {
      problems.push(`${file}: 两边内容不同`);
    }
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const problems = skillDrift(root);
  if (problems.length > 0) {
    console.error(`两份技能目录不一致（${SIDES.join(" 与 ")}）：`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error("改好一边后把整个技能目录复制到另一边。");
    process.exit(1);
  }
  console.log(`两份技能目录一致（${SIDES.join(" 与 ")}）。`);
}
