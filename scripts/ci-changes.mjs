// 这次改动要不要跑代码检查、要不要跑 Rust 检查：只看改到的目录，不猜内容。
//   只改文档 → 只跑文档检查；只改前端（可以带文档）→ 跳过 Rust；其余全跑。
// push 到 main、维护分支和手动触发总是全跑，所以 PR 里跳过的 Rust 检查合入后还会跑一遍。
//
// 用法：node scripts/ci-changes.mjs <base> <head>（不带参数时全跑），输出写进 $GITHUB_OUTPUT。
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const isDocs = (path) =>
  /^(?:README|GLOSSARY|AGENTS|CLAUDE|CONTRIBUTING|PRODUCT)\.md$/.test(path) ||
  /^(?:docs|design)\/.*\.md$/.test(path) ||
  /^\.(?:claude|agents)\//.test(path);

/** Rust 一侧也读的前端文件：生成的类型，和 thumbnail/tests.rs 对照的缩略图档位。 */
const isSharedWithRust = (path) => path.startsWith("src/bindings/") || path === "src/wall/thumbnailTier.ts";

const isFrontend = (path) => /^(?:src|e2e|public)\//.test(path) && !isSharedWithRust(path);

/** 改到的文件 → 要跑哪些。空列表说明取不到改动，全跑。 */
export function checksFor(paths) {
  if (paths.length === 0) return { code: true, rust: true };
  return {
    code: !paths.every(isDocs),
    rust: !paths.every((path) => isDocs(path) || isFrontend(path)),
  };
}

function changedPaths(base, head) {
  // 改名按“删一个、加一个”列出，新旧两个位置都算数。
  const output = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"], {
    encoding: "utf8",
  });
  return output.split("\0").filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head] = process.argv.slice(2);
  const { code, rust } = checksFor(base && head ? changedPaths(base, head) : []);
  console.log(`code=${code}\nrust=${rust}`);
}
