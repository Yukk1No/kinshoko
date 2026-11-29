#!/usr/bin/env node
// 把 Kubai Icons 技能装到本机的技能目录（docs/agents/kubai-icons.md）。
// 技能的许可证只允许原样分享，所以它不进仓库：这里按固定提交克隆，目录在 .gitignore 里。
//
//   node scripts/kubai-skill.mjs                 装到 .claude/skills/kubai-icons（Claude Code）
//   node scripts/kubai-skill.mjs --agent codex   装到 .agents/skills/kubai-icons（Codex）
//
// 已经装过且是同一个提交时什么也不做；提交不同时换成这里写的提交。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "https://github.com/kubai087/kubai-icons";
// 与 package.json 里 kubai-icons-react 的版本同一天发布的提交；升级包时一起换。
export const COMMIT = "987587493594827d16df1ac1e555e3b5c7919d16";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function targetDir(argv) {
  const i = argv.indexOf("--agent");
  const agent = i === -1 ? "claude" : argv[i + 1];
  if (agent === "claude") return join(ROOT, ".claude", "skills", "kubai-icons");
  if (agent === "codex") return join(ROOT, ".agents", "skills", "kubai-icons");
  throw new Error(`--agent takes claude or codex, got ${agent}`);
}

const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return r.stdout.trim();
};

function installedCommit(dir) {
  if (!existsSync(join(dir, ".git"))) return null;
  try {
    return git(dir, "rev-parse", "HEAD");
  } catch {
    return null;
  }
}

function main() {
  const dir = targetDir(process.argv.slice(2));
  if (installedCommit(dir) === COMMIT) {
    console.log(`kubai-icons skill already at ${COMMIT.slice(0, 7)}: ${dir}`);
    return;
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "--quiet");
  git(dir, "remote", "add", "origin", REPO);
  git(dir, "fetch", "--quiet", "--depth", "1", "origin", COMMIT);
  git(dir, "checkout", "--quiet", "FETCH_HEAD");
  if (!existsSync(join(dir, "SKILL.md"))) throw new Error(`no SKILL.md in ${dir}`);
  console.log(`kubai-icons skill installed at ${COMMIT.slice(0, 7)}: ${dir}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
