// 测试版更新通道（#204）：发布一个 Release 后，决定要不要把它的 latest.json 复制到固定的预发布
// Release `channel-beta`。由 .github/workflows/beta-channel.yml 调用。
//
// 用法：node scripts/release/beta-channel.mjs <标签> <owner/repo> <是否预发布 true|false> <发布的 latest.json> [通道现有的 latest.json]
// 要更新时退出码 0 并在标准输出写 `update=true`；不更新时写 `update=false`；清单不对时把原因写到标准错误，退出码 1。
// 原因同时写到标准错误，工作流把它记进日志。
// 发布前由 release.yml 调用：node scripts/release/beta-channel.mjs --upload-draft <标签> <附件...>
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const CHANNEL_TAG = "channel-beta";
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parse(version) {
  const m = SEMVER.exec(version ?? "");
  if (!m) throw new Error(`版本号不是 semver：${version}`);
  return { core: m.slice(1, 4).map(Number), pre: m[4] === undefined ? [] : m[4].split(".") };
}

/** SemVer 2.0 的先后：负数表示 a 较旧。预发布低于同号正式版，纯数字的标识按数字比。 */
export function compareVersions(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}

/** 发布的清单必须是这个标签的版本，安装包在原仓库这个版本的 Release 里，并带签名。 */
function validate(tag, manifest, repo) {
  if (manifest?.version === undefined || `v${manifest.version}` !== tag) {
    throw new Error(`latest.json 的版本 ${manifest?.version} 与标签 ${tag} 不一致。`);
  }
  parse(manifest.version);
  const prefix = `https://github.com/${repo}/releases/download/${tag}/`;
  for (const name of ["windows-x86_64-nsis", "windows-x86_64"]) {
    const platform = manifest.platforms?.[name];
    if (!platform?.url?.startsWith(prefix)) {
      throw new Error(`latest.json 的 ${name} 安装包地址不在 ${prefix} 下：${platform?.url}`);
    }
    if (typeof platform.signature !== "string" || platform.signature.trim() === "") {
      throw new Error(`latest.json 的 ${name} 没有更新签名。`);
    }
  }
}

// GitHub 的 latest 不含预发布，建草稿、补传和发布后都按同一规则判断。
const isPrereleaseVersion = (version) => version.includes("-");

/** 先建空草稿，再和重跑一样读回实际标记，确认通道正确后才上传附件。 */
export function uploadDraft(tag, files, gh = (args) => spawnSync("gh", args, { encoding: "utf8" })) {
  const version = tag.slice(1);
  const pre = isPrereleaseVersion(version);
  const view = ["release", "view", tag, "--json", "isDraft,isPrerelease"];
  let release = gh(view);
  if (release.status !== 0) {
    const args = ["release", "create", tag, "--draft"];
    if (pre) args.push("--prerelease");
    args.push("--title", `Kinshoko ${version}`, "--generate-notes");
    const created = gh(args);
    if (created.status !== 0) throw new Error(`建立草稿 ${tag} 失败：${created.stderr || created.error}`);
    release = gh(view);
    if (release.status !== 0) throw new Error(`读取草稿 ${tag} 失败：${release.stderr || release.error}`);
  }

  const { isDraft, isPrerelease } = JSON.parse(release.stdout);
  if (isDraft !== true) throw new Error(`Release ${tag} 已经发布或无法确认草稿状态，不覆盖它的附件。`);
  if (isPrerelease !== pre) {
    throw new Error(
      `草稿 ${tag} 的预发布标记与版本号不符（isPrerelease=${isPrerelease}）。请${pre ? "勾选" : "取消勾选"}“Set as a pre-release”或重建草稿后重跑，未上传附件。`,
    );
  }
  const upload = gh(["release", "upload", tag, ...files, "--clobber"]);
  if (upload.status !== 0) throw new Error(`上传 ${tag} 附件失败：${upload.stderr || upload.error}`);
}

// 维护者发布时仍可能改动预发布标记，发布后再检查一次。
function checkClassification(version, prerelease) {
  const pre = isPrereleaseVersion(version);
  if (pre && !prerelease) {
    throw new Error(
      `${version} 没有标为预发布：它可能已成为 GitHub 的 latest，正式版通道的画师会收到它。立即在 Release 页面勾上“Set as a pre-release”。`,
    );
  }
  if (!pre && prerelease) {
    throw new Error(
      `正式版 ${version} 标成了预发布：正式版通道收不到它。在 Release 页面取消“Set as a pre-release”并设为 latest，再转回草稿发布一次以写入测试版通道。`,
    );
  }
}

/**
 * 测试版通道收测试版、候选版和正式版中最新的：发布的版本不比通道里的旧就写入（同一版本重跑照样覆盖）。
 * 比通道里的旧（例如测试新版期间补发旧系列的修复版）时不动通道。
 */
export function planBetaChannel({ tag, published, prerelease, current, repo }) {
  if (tag === CHANNEL_TAG) return { update: false, reason: `${CHANNEL_TAG} 是测试版通道本身，不处理。` };
  validate(tag, published, repo);
  checkClassification(published.version, prerelease);
  const version = published.version;
  if (current === null) {
    return { update: true, version, reason: `测试版通道还没有 latest.json，写入 ${version}。` };
  }
  if (compareVersions(version, current.version) < 0) {
    return { update: false, version, reason: `测试版通道已是更新的 ${current.version}，${version} 不写入。` };
  }
  return { update: true, version, reason: `测试版通道从 ${current.version} 更新到 ${version}。` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] === "--upload-draft") {
    try {
      uploadDraft(process.argv[3], process.argv.slice(4));
      process.exit(0);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
  }
  const [tag, repo, prerelease, publishedPath, currentPath] = process.argv.slice(2);
  if ((!publishedPath || !["true", "false"].includes(prerelease)) && tag !== CHANNEL_TAG) {
    console.error(
      "用法：node scripts/release/beta-channel.mjs <标签> <owner/repo> <是否预发布 true|false> <发布的 latest.json> [通道现有的 latest.json]",
    );
    process.exit(2);
  }
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  try {
    const plan = planBetaChannel({
      tag,
      repo,
      prerelease: prerelease === "true",
      published: tag === CHANNEL_TAG ? null : read(publishedPath),
      current: currentPath && existsSync(currentPath) ? read(currentPath) : null,
    });
    console.error(plan.reason);
    console.log(`update=${plan.update}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
