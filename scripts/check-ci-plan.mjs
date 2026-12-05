// CI 汇总的封闭门禁：分类输出、job 结论、矩阵逐片结论和分片回执必须互相吻合。
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CATEGORIES, FULL_JOBS, JOBS, MATRIX_JOBS, PLAN_SCHEMA_VERSION, jobsForCategories } from "./ci-path-plan.mjs";

const JOB_SET = new Set(JOBS);
const CATEGORY_SET = new Set(CATEGORIES);
const MATRIX_LABEL = Object.freeze({
  "frontend-test": "前端测试",
  rust: "Rust 测试",
});

const parseList = (value) => (typeof value === "string" && value.length > 0 ? value.split(",") : []);
const sameJobs = (a, b) => a.length === b.length && a.every((job, index) => job === b[index]);
const orderedUniqueValidJobs = (value) => {
  const jobs = parseList(value);
  return jobs.every((job) => JOB_SET.has(job)) && new Set(jobs).size === jobs.length
    ? [...jobs].sort((a, b) => JOBS.indexOf(a) - JOBS.indexOf(b))
    : null;
};

function validatePlan(outputs, enabled) {
  const errors = [];
  if (!outputs || typeof outputs !== "object") {
    return {
      errors: ["classify outputs are missing"],
      plan: {
        category: "invalid",
        categories: [],
        reasons: [],
        candidateJobs: [],
        candidateSkippedJobs: [],
        expectedJobs: [],
        expectedSkippedJobs: [],
      },
    };
  }
  if (outputs.schema_version !== PLAN_SCHEMA_VERSION) errors.push("classify schema version is missing or wrong");
  const categories = parseList(outputs.categories);
  if (categories.some((category) => !CATEGORY_SET.has(category)) || new Set(categories).size !== categories.length) {
    errors.push(`bad category list: ${outputs.categories ?? "<empty>"}`);
  }
  const category = outputs.category;
  const validCategory =
    category === "full" ||
    category === "mixed" ||
    (CATEGORIES.includes(category) && categories.length === 1 && categories[0] === category);
  if (!validCategory) errors.push(`bad category: ${category ?? "<empty>"}`);
  if (category === "full" && categories.length !== 0) errors.push("full plan must not carry whitelist categories");
  if (category === "mixed" && categories.length < 2) errors.push("mixed plan must carry at least two categories");

  const candidateJobs = orderedUniqueValidJobs(outputs.candidate_jobs);
  const expectedJobs = orderedUniqueValidJobs(outputs.expected_jobs);
  const candidateSkippedJobs = orderedUniqueValidJobs(outputs.candidate_skipped_jobs);
  const expectedSkippedJobs = orderedUniqueValidJobs(outputs.expected_skipped_jobs);
  if (!candidateJobs || candidateJobs.length === 0)
    errors.push("candidate job list is empty, malformed, or contains an unknown job");
  if (!expectedJobs || expectedJobs.length === 0)
    errors.push("expected job list is empty, malformed, or contains an unknown job");
  if (!candidateSkippedJobs) errors.push("candidate skip list is malformed or contains an unknown job");
  if (!expectedSkippedJobs) errors.push("expected skip list is malformed or contains an unknown job");

  if (candidateJobs && expectedJobs && candidateSkippedJobs && expectedSkippedJobs) {
    const derivedCandidate = categories.length === 0 ? [...FULL_JOBS] : jobsForCategories(categories);
    if (
      !sameJobs(
        candidateJobs,
        [...derivedCandidate].sort((a, b) => JOBS.indexOf(a) - JOBS.indexOf(b)),
      )
    ) {
      errors.push("candidate jobs do not match the closed category-to-job mapping");
    }
    const derivedExpected = enabled ? candidateJobs : [...JOBS];
    if (!sameJobs(expectedJobs, derivedExpected)) {
      errors.push(`expected jobs do not match ${enabled ? "enabled" : "observe"} mode`);
    }
    if (
      !sameJobs(
        [...candidateJobs, ...candidateSkippedJobs].sort((a, b) => JOBS.indexOf(a) - JOBS.indexOf(b)),
        [...JOBS],
      )
    ) {
      errors.push("candidate run/skip lists do not partition the job directory");
    }
    if (
      !sameJobs(
        [...expectedJobs, ...expectedSkippedJobs].sort((a, b) => JOBS.indexOf(a) - JOBS.indexOf(b)),
        [...JOBS],
      )
    ) {
      errors.push("expected run/skip lists do not partition the job directory");
    }
  }

  let reasons = [];
  try {
    reasons = JSON.parse(outputs.reasons ?? "[]");
    if (!Array.isArray(reasons) || reasons.some((reason) => typeof reason !== "string")) throw new Error("bad reasons");
  } catch {
    errors.push("classification reasons are not a JSON string array");
    reasons = [];
  }
  return {
    errors,
    plan: {
      category: category ?? "invalid",
      categories,
      reasons,
      candidateJobs: candidateJobs ?? [],
      candidateSkippedJobs: candidateSkippedJobs ?? [],
      expectedJobs: expectedJobs ?? [],
      expectedSkippedJobs: expectedSkippedJobs ?? [],
    },
  };
}

export function latestMatrixConclusions(jobs, matrixJob) {
  const label = MATRIX_LABEL[matrixJob];
  const result = new Map();
  for (const job of jobs) {
    const match = job.name?.match(new RegExp(`^${label}（([123])/3）$`));
    if (!match) continue;
    const partition = Number(match[1]);
    const previous = result.get(partition);
    const attempt = job.run_attempt ?? 0;
    const completed = job.completed_at ?? "";
    if (!previous || attempt > previous.attempt || (attempt === previous.attempt && completed > previous.completed)) {
      result.set(partition, { partition, attempt, completed, conclusion: job.conclusion, name: job.name });
    }
  }
  return result;
}

export function parseReceipt(text) {
  const parts = text.trim().split("|");
  if (parts.length !== 5) return null;
  const [family, sha, runId, attempt, partition] = parts;
  if (
    !/^[a-z-]+$/.test(family) ||
    !/^[0-9a-f]{40}$/.test(sha) ||
    !/^\d+$/.test(runId) ||
    !/^\d+$/.test(attempt) ||
    !/^[123]$/.test(partition)
  ) {
    return null;
  }
  return { family, sha, runId, attempt: Number(attempt), partition: Number(partition) };
}

function receiptFiles(root) {
  if (!root || !existsSync(root)) return [];
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(root);
  return files;
}

export function readReceipts(root) {
  return receiptFiles(root).flatMap((path) => {
    try {
      const receipt = parseReceipt(readFileSync(path, "utf8"));
      return receipt ? [{ ...receipt, path }] : [];
    } catch {
      return [];
    }
  });
}

function validateMatrixReceipts(matrixJob, outputs, receipts, context) {
  const errors = [];
  for (let partition = 1; partition <= 3; partition += 1) {
    const output = outputs?.[`part_${partition}`];
    if (output) {
      const receipt = parseReceipt(output);
      if (
        !receipt ||
        receipt.family !== matrixJob ||
        receipt.partition !== partition ||
        receipt.sha !== context.sha ||
        receipt.runId !== context.runId
      ) {
        errors.push(`${matrixJob} part ${partition} has a malformed, wrong-SHA, or wrong-run output receipt`);
      }
      continue;
    }

    const candidates = receipts
      .filter((receipt) => receipt.family === matrixJob && receipt.partition === partition)
      .sort((a, b) => b.attempt - a.attempt);
    const latest = candidates[0];
    if (!latest) {
      errors.push(`${matrixJob} part ${partition} receipt is missing`);
    } else if (latest.sha !== context.sha || latest.runId !== context.runId) {
      errors.push(`${matrixJob} part ${partition} receipt is for the wrong SHA or run`);
    }
  }
  return errors;
}

export function evaluateGate({ needs, matrixConclusions, receipts, context, enabled }) {
  const errors = [];
  const classify = needs?.classify;
  if (!classify) {
    errors.push("classify is missing from needs");
  } else if (classify.result !== "success") {
    errors.push(`classify result is ${classify.result ?? "missing"}`);
  }
  const { errors: planErrors, plan } = validatePlan(classify?.outputs, enabled);
  errors.push(...planErrors);
  if (context.cancelled) errors.push("the workflow was cancelled");

  for (const job of plan.expectedJobs) {
    const entry = needs?.[job];
    if (!entry) {
      errors.push(`${job} is missing from needs`);
    } else if (entry.result !== "success") {
      errors.push(`${job} was expected to run but ended as ${entry.result ?? "missing"}`);
    }
  }
  for (const job of plan.expectedSkippedJobs) {
    const entry = needs?.[job];
    if (!entry) {
      errors.push(`${job} is missing from needs`);
    } else if (entry.result !== "skipped") {
      errors.push(`${job} was expected to skip but ended as ${entry.result ?? "missing"}`);
    }
  }

  for (const matrixJob of MATRIX_JOBS) {
    if (!plan.expectedJobs.includes(matrixJob)) continue;
    const parts = matrixConclusions?.[matrixJob];
    for (let partition = 1; partition <= 3; partition += 1) {
      const part = parts?.get(partition);
      if (!part) errors.push(`${matrixJob} part ${partition} is missing from the run`);
      else if (part.conclusion !== "success")
        errors.push(`${matrixJob} part ${partition} latest conclusion is ${part.conclusion ?? "missing"}`);
    }
    errors.push(...validateMatrixReceipts(matrixJob, needs?.[matrixJob]?.outputs, receipts ?? [], context));
  }

  const lines = [
    `category: ${plan.category}`,
    `candidate jobs: ${plan.candidateJobs.join(", ") || "<none>"}`,
    `candidate skipped: ${plan.candidateSkippedJobs.join(", ") || "<none>"}`,
    `expected jobs: ${plan.expectedJobs.join(", ") || "<none>"}`,
    `expected skipped: ${plan.expectedSkippedJobs.join(", ") || "<none>"}`,
    `classification reasons: ${plan.reasons.join("; ") || "none"}`,
  ];
  for (const matrixJob of MATRIX_JOBS) {
    if (!plan.expectedJobs.includes(matrixJob)) continue;
    const parts = [...(matrixConclusions?.[matrixJob]?.values() ?? [])].sort((a, b) => a.partition - b.partition);
    lines.push(
      `${matrixJob}: ${parts.map((part) => `${part.partition}/${part.conclusion}/attempt ${part.attempt}`).join(", ")}`,
    );
  }
  return { errors, lines, plan };
}

async function fetchRunJobs({ apiUrl, repository, runId, token }) {
  const jobs = [];
  for (let page = 1; ; page += 1) {
    const response = await fetch(
      `${apiUrl}/repos/${repository}/actions/runs/${runId}/jobs?per_page=100&filter=all&page=${page}`,
      {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2022-11-28",
        },
      },
    );
    if (!response.ok) throw new Error(`GitHub jobs API returned ${response.status}`);
    const body = await response.json();
    jobs.push(...body.jobs);
    if (body.jobs.length < 100) return jobs;
  }
}

async function main() {
  const context = {
    sha: process.env.GITHUB_SHA ?? "",
    runId: process.env.GITHUB_RUN_ID ?? "",
    cancelled: process.env.WORKFLOW_CANCELLED === "true",
  };
  const enabled = process.env.CI_PATH_SELECT_ENABLED === "true";
  const needs = JSON.parse(process.env.NEEDS_JSON ?? "{}");
  const preliminary = validatePlan(needs.classify?.outputs, enabled).plan;
  let runJobs = [];
  try {
    if (preliminary.expectedJobs.some((job) => MATRIX_JOBS.includes(job))) {
      runJobs = await fetchRunJobs({
        apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
        repository: process.env.GITHUB_REPOSITORY,
        runId: context.runId,
        token: process.env.GH_TOKEN,
      });
    }
  } catch (error) {
    runJobs = [];
    needs.__api_error = error.message;
  }
  const matrixConclusions = Object.fromEntries(
    MATRIX_JOBS.map((matrixJob) => [matrixJob, latestMatrixConclusions(runJobs, matrixJob)]),
  );
  const result = evaluateGate({
    needs,
    matrixConclusions,
    receipts: readReceipts(process.env.CI_RECEIPT_DIR),
    context,
    enabled,
  });
  if (needs.__api_error) result.errors.unshift(`GitHub jobs API failed: ${needs.__api_error}`);

  const summary = [
    "## CI 汇总",
    "",
    ...result.lines.map((line) => `- ${line}`),
    "",
    result.errors.length === 0 ? "门禁通过。" : "### 门禁失败",
    ...result.errors.map((error) => `- ${error}`),
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  process.exitCode = result.errors.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
