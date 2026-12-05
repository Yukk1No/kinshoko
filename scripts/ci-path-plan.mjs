// CI 路径分类只产出“这一轮应跑哪些 job”的封闭计划；输入不完整时降级为全量，绝不猜轻量。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const JOBS = Object.freeze([
  "frontend-static",
  "frontend-test",
  "rust-lint",
  "rust",
  "rust-render",
  "hardcoded-text",
  "workflows",
  "app",
  "docs",
  "probe-guard",
]);

export const MATRIX_JOBS = Object.freeze(["frontend-test", "rust"]);
export const CATEGORIES = Object.freeze(["frontend", "rust", "docs", "tool-probe", "probe-script"]);
export const PLAN_SCHEMA_VERSION = "1";

const JOB_INDEX = new Map(JOBS.map((job, index) => [job, index]));
export const FULL_JOBS = JOBS.filter((job) => job !== "docs");

const RUN_SETS = Object.freeze({
  frontend: ["frontend-static", "frontend-test", "hardcoded-text"],
  rust: ["frontend-static", "rust-lint", "rust", "rust-render", "hardcoded-text", "docs"],
  docs: ["docs"],
  "tool-probe": ["docs"],
  "probe-script": ["probe-guard", "frontend-static", "docs"],
});

const orderedJobs = (jobs) => [...new Set(jobs)].sort((a, b) => JOB_INDEX.get(a) - JOB_INDEX.get(b));

const isRegularMode = (mode) => mode === "100644" || mode === "100755";
const isRegularChange = (change) => {
  const oldOk = change.status === "A" ? change.oldMode === "000000" : isRegularMode(change.oldMode);
  const newOk = change.status === "D" ? change.newMode === "000000" : isRegularMode(change.newMode);
  return oldOk && newOk;
};

const isFrontendPath = (path) =>
  path === "src/pixiv/pixiv.css" ||
  path === "src/pixiv/compass/densityTier.ts" ||
  (path.startsWith("src/pixiv/") && /\/[^/]+\.test\.tsx?$/.test(path));

const isRustPath = (path) =>
  path === "crates/kinshoko-core/src/workspace/vocabulary.rs" ||
  path === "crates/kinshoko-core/src/workspace/vocabulary/tests.rs" ||
  path === "crates/kinshoko-core/examples/tag_catalog_cost.rs" ||
  (path.startsWith("crates/kinshoko-core/tests/") && path.endsWith(".rs"));

const isDocsPath = (path) =>
  path === "README.md" ||
  path === "GLOSSARY.md" ||
  path === "AGENTS.md" ||
  (((path.startsWith("docs/") && !/^docs\/validation\/release-checklist.*\.md$/.test(path)) ||
    path.startsWith("design/")) &&
    path.endsWith(".md")) ||
  (path.startsWith(".claude/rules/") && path.endsWith(".md")) ||
  path.startsWith(".agents/skills/") ||
  path.startsWith(".claude/skills/");

const isToolProbePath = (path) =>
  path.startsWith("tools/downscale-probe/") ||
  path.startsWith("tools/tagger-probe/") ||
  /^docs\/validation\/sample-manifest\.[^/]+\.json$/.test(path);

const isProbeScriptPath = (path) => path.startsWith("scripts/probe/") && /\.(?:py|mjs)$/.test(path);

const HIGH_RISK = [
  /^src\/ipc(?:\/|$)/,
  /^src\/ipc\.ts$/,
  /^src\/bindings\//,
  /^src-tauri\//,
  /^scripts\/check-command-names\.mjs$/,
  /^scripts\/(?:ci-path-plan|check-ci-plan)(?:\.test)?\.mjs$/,
  /^crates\/pin-(?:shell|render)\//,
  /^src\/(?:desktop|viewer|shell|workspace|library|wall|ui)\//,
  /^src\/App\.tsx$/,
  /^src\/(?:main|index)\.tsx?$/,
  /^src\/styles\//,
  /^src\/i18n\//,
  /^e2e\//,
  /^(?:Cargo\.toml|Cargo\.lock|package(?:-lock)?\.json|vite\.config\.ts|biome\.json|rust-toolchain\.toml)$/,
  /^\.github\/(?:workflows|actions)\//,
  /^scripts\/release\//,
  /^docs\/validation\/release-checklist.*\.md$/,
];

export function isHighRiskPath(path) {
  return HIGH_RISK.some((pattern) => pattern.test(path));
}

function classifyOne(change) {
  const { path, status } = change;
  if (isHighRiskPath(path)) return { category: null, reason: `high-risk: ${path}` };
  if (isFrontendPath(path)) {
    return status === "M"
      ? { category: "frontend" }
      : { category: null, reason: `frontend whitelist accepts modifications only: ${status} ${path}` };
  }
  if (isRustPath(path)) {
    return status === "M" || status === "A"
      ? { category: "rust" }
      : { category: null, reason: `rust whitelist accepts additions or modifications only: ${status} ${path}` };
  }
  if (isDocsPath(path)) {
    return status === "M" || status === "A" || status === "D"
      ? { category: "docs" }
      : { category: null, reason: `docs whitelist does not accept status ${status}: ${path}` };
  }
  if (isToolProbePath(path)) {
    return status === "M" || status === "A" || status === "D"
      ? { category: "tool-probe" }
      : { category: null, reason: `tool probe whitelist does not accept status ${status}: ${path}` };
  }
  if (isProbeScriptPath(path)) {
    return status === "M" || status === "A" || status === "D"
      ? { category: "probe-script" }
      : { category: null, reason: `probe script whitelist does not accept status ${status}: ${path}` };
  }
  return { category: null, reason: `unknown path: ${path}` };
}

export function jobsForCategories(categories) {
  if (categories.includes("frontend") && categories.includes("rust")) return [...FULL_JOBS];
  const jobs = categories.flatMap((category) => RUN_SETS[category] ?? []);
  const selected = new Set(jobs);
  if (selected.has("frontend-test")) selected.delete("docs");
  return orderedJobs(selected);
}

export function planFromChanges(changes, { eventName = "pull_request", enabled = false, inputProblems = [] } = {}) {
  const reasons = [];
  let categories = [];
  let degraded = inputProblems.length > 0;
  reasons.push(...inputProblems);

  if (eventName !== "pull_request") {
    categories = [];
    reasons.push(`event ${eventName} requires the full plan`);
  } else if (changes.length === 0) {
    degraded = true;
    reasons.push("empty change list cannot be explained");
  } else {
    if (changes.some((change) => change.status.startsWith("R") || change.status.startsWith("C"))) {
      degraded = true;
      reasons.push("rename or copy records require the full plan");
    }
    if (changes.some((change) => change.status === "A") && changes.some((change) => change.status === "D")) {
      degraded = true;
      reasons.push("addition and deletion in the same diff require the full plan");
    }
    if (changes.some((change) => !isRegularChange(change) || change.status === "T" || change.status.length !== 1)) {
      degraded = true;
      reasons.push("type change, symlink, submodule, or unknown status requires the full plan");
    }

    const hits = [];
    for (const change of changes) {
      const hit = classifyOne(change);
      if (hit.category) hits.push(hit.category);
      else reasons.push(hit.reason);
    }
    categories = [...new Set(hits)].sort();
    if (reasons.some((reason) => reason.startsWith("high-risk:") || reason.startsWith("unknown path:"))) {
      degraded = true;
    }
    if (categories.includes("frontend") && categories.includes("rust")) {
      reasons.push("frontend and rust whitelist paths are mixed");
    }
  }

  const effectiveCategories =
    degraded || reasons.some((reason) => /high-risk|unknown path|whitelist|mixed/.test(reason)) ? [] : categories;
  const candidateJobs = effectiveCategories.length === 0 ? [...FULL_JOBS] : jobsForCategories(effectiveCategories);
  const expectedJobs = enabled ? candidateJobs : [...JOBS];
  const candidateSkippedJobs = JOBS.filter((job) => !candidateJobs.includes(job));
  const expectedSkippedJobs = JOBS.filter((job) => !expectedJobs.includes(job));
  const category =
    degraded || effectiveCategories.length === 0
      ? "full"
      : effectiveCategories.length === 1
        ? effectiveCategories[0]
        : "mixed";

  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    category,
    categories: effectiveCategories,
    reasons,
    degraded,
    candidateJobs,
    candidateSkippedJobs,
    expectedJobs,
    expectedSkippedJobs,
  };
}

export function parseGitDiffRaw(output) {
  if (output.length === 0) return [];
  if (!output.endsWith("\0")) throw new Error("truncated git diff raw: missing terminating NUL");
  const tokens = output.slice(0, -1).split("\0");
  const changes = [];
  for (let index = 0; index < tokens.length; ) {
    const header = tokens[index++];
    if (!header.startsWith(":")) throw new Error(`bad git diff raw header: ${header.slice(0, 80)}`);
    const parts = header.slice(1).split(" ");
    if (parts.length < 5) throw new Error(`short git diff raw header: ${header.slice(0, 80)}`);
    const [oldMode, newMode, , , rawStatus] = parts;
    const status = rawStatus.replace(/\d+$/, "");
    const oldPath = status === "R" || status === "C" ? tokens[index++] : undefined;
    const path = tokens[index++];
    if ((status === "R" || status === "C") && !oldPath) throw new Error("git diff raw rename without an old path");
    if (!path) throw new Error("git diff raw entry without a path");
    changes.push({ oldMode, newMode, status, path, ...(oldPath ? { oldPath } : {}) });
  }
  return changes;
}

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
}

function ensureCommit(sha) {
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
  } catch {
    git(["fetch", "--no-tags", "origin", sha]);
  }
}

const reasonsBytes = (reasons) => Buffer.byteLength(JSON.stringify(reasons), "utf8");

export function capReasons(reasons, maxBytes = 8192) {
  if (reasonsBytes(reasons) <= maxBytes) return reasons;
  const total = reasons.length;
  const kept = [];
  for (const reason of reasons) {
    const candidate = [...kept, reason];
    const omitted = total - candidate.length;
    const withSummary = [...candidate, `… 共 ${total} 条原因，已省略 ${omitted} 条`];
    if (reasonsBytes(withSummary) > maxBytes) break;
    kept.push(reason);
  }
  const omitted = total - kept.length;
  return [...kept, `… 共 ${total} 条原因，已省略 ${omitted} 条`];
}

function outputLine(key, value) {
  return `${key}=${String(value).replaceAll("\n", "\\n")}`;
}

export function outputLines(plan) {
  const lines = [
    outputLine("schema_version", plan.schemaVersion),
    outputLine("category", plan.category),
    outputLine("categories", plan.categories.join(",")),
    outputLine("degraded", plan.degraded),
    outputLine("reasons", JSON.stringify(capReasons(plan.reasons))),
    outputLine("candidate_jobs", plan.candidateJobs.join(",")),
    outputLine("candidate_skipped_jobs", plan.candidateSkippedJobs.join(",")),
    outputLine("expected_jobs", plan.expectedJobs.join(",")),
    outputLine("expected_skipped_jobs", plan.expectedSkippedJobs.join(",")),
    outputLine(
      "expects_matrix",
      plan.expectedJobs.some((job) => MATRIX_JOBS.includes(job)),
    ),
    outputLine(
      "frontend_static_needs_build",
      plan.expectedJobs.includes("frontend-test") && !plan.expectedJobs.includes("rust"),
    ),
  ];
  for (const job of JOBS) lines.push(outputLine(`run_${job.replaceAll("-", "_")}`, plan.expectedJobs.includes(job)));
  return lines;
}

export function collectPullRequestPlan(event, { enabled = false } = {}) {
  const inputProblems = [];
  let changes = [];
  const base = event?.pull_request?.base?.sha;
  const head = event?.pull_request?.head?.sha;
  if (!base || !head) {
    inputProblems.push("pull_request event lacks base or head sha");
  } else {
    try {
      ensureCommit(base);
      ensureCommit(head);
      let mergeBase = "";
      try {
        mergeBase = git(["merge-base", base, head]).trim();
      } catch {
        inputProblems.push(`no merge-base for ${base} and ${head}`);
      }
      if (mergeBase) {
        const diff = git(["diff", "--raw", "-z", "-M", mergeBase, head, "--"]);
        changes = parseGitDiffRaw(diff);
      }
    } catch (error) {
      inputProblems.push(`git input failed: ${error.message.split("\n")[0]}`);
    }
  }
  return planFromChanges(changes, { eventName: "pull_request", enabled, inputProblems });
}

export function planForWorkflowEvent(event, eventName, { enabled = false } = {}) {
  if (eventName === "pull_request") return collectPullRequestPlan(event, { enabled });
  return planFromChanges([], {
    eventName,
    enabled,
    inputProblems: eventName === "push" || eventName === "workflow_dispatch" ? [] : [`unsupported event ${eventName}`],
  });
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME ?? "";
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const event = eventPath ? JSON.parse(readFileSync(eventPath, "utf8")) : {};
  const enabled = process.env.CI_PATH_SELECT_ENABLED === "true";
  const plan = planForWorkflowEvent(event, eventName, { enabled });
  process.stdout.write(`${outputLines(plan).join("\n")}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
