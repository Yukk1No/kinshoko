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
const MATRIX_TEST_STEP = Object.freeze({
  "frontend-test": "前端测试",
  rust: "核心 crate、钉图平台层与应用壳测试",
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
  if (outputs.degraded !== "true" && outputs.degraded !== "false")
    errors.push("degraded is missing or is not a boolean string");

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
      outputs.degraded === "true" &&
      (category !== "full" || categories.length !== 0 || !sameJobs(candidateJobs, [...FULL_JOBS]))
    ) {
      errors.push("degraded plan must be the full candidate plan");
    }
    const derivedFrontendBuild = expectedJobs.includes("frontend-test") && !expectedJobs.includes("rust");
    if (outputs.frontend_static_needs_build !== String(derivedFrontendBuild)) {
      errors.push("frontend static build flag does not match the validated execution plan");
    }
    const derivedExpectsMatrix = expectedJobs.some((job) => MATRIX_JOBS.includes(job));
    if (outputs.expects_matrix !== String(derivedExpectsMatrix)) {
      errors.push("matrix expectation flag does not match the validated execution plan");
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

const matrixRecord = (job, matrixJob, partition) => {
  const step = job.steps?.find((candidate) => candidate.name === MATRIX_TEST_STEP[matrixJob]);
  return {
    partition,
    attempt: job.run_attempt ?? 0,
    jobId: job.id,
    started: job.started_at ?? "",
    completed: job.completed_at ?? "",
    conclusion: job.conclusion,
    name: job.name,
    testStep: step
      ? {
          status: step.status,
          conclusion: step.conclusion,
          started: step.started_at ?? "",
          completed: step.completed_at ?? "",
        }
      : null,
  };
};

export function matrixJobRecords(jobs, matrixJob) {
  const label = MATRIX_LABEL[matrixJob];
  const result = new Map();
  for (const job of jobs) {
    const match = job.name?.match(new RegExp(`^${label}（([123])/3）$`));
    if (!match) continue;
    const partition = Number(match[1]);
    const record = matrixRecord(job, matrixJob, partition);
    if (!result.has(partition)) result.set(partition, []);
    result.get(partition).push(record);
  }
  return result;
}

export function latestMatrixConclusions(jobs, matrixJob) {
  const grouped = matrixJobRecords(jobs, matrixJob);
  const result = new Map();
  for (const [partition, executions] of grouped) {
    let latest;
    for (const record of executions) {
      if (
        !latest ||
        record.attempt > latest.attempt ||
        (record.attempt === latest.attempt && record.completed > latest.completed)
      ) {
        latest = record;
      }
    }
    result.set(partition, { ...latest, executions });
  }
  return result;
}

const executionKey = (record) => {
  const started = record.testStep?.started || record.started || "";
  const completed = record.testStep?.completed || record.completed || "";
  return `${started}\0${completed}`;
};

export function executionRecordForReceipt(part) {
  if (!part) return null;
  const executions = part.executions?.length ? part.executions : [part];
  const key = executionKey(part);
  return executions.filter((record) => executionKey(record) === key).sort((a, b) => a.attempt - b.attempt)[0] ?? null;
}

export function receiptAttemptForExecution(part) {
  return executionRecordForReceipt(part)?.attempt ?? null;
}

function validateSuccessfulTestStep(matrixJob, part) {
  if (!part) return [];
  if (!part.testStep) return [`${matrixJob} part ${part.partition} test step is missing`];
  const errors = [];
  if (part.testStep.status !== "completed" || part.testStep.conclusion !== "success") {
    errors.push(
      `${matrixJob} part ${part.partition} test step ended as ${part.testStep.conclusion ?? part.testStep.status ?? "missing"}`,
    );
  }
  if (!part.testStep.started || !part.testStep.completed) {
    errors.push(`${matrixJob} part ${part.partition} test step lacks execution timestamps`);
  }
  return errors;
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

function validateMatrixReceipts(matrixJob, outputs, receipts, context, parts) {
  const errors = [];
  for (let partition = 1; partition <= 3; partition += 1) {
    const expectedAttempt = receiptAttemptForExecution(parts?.get(partition));
    if (!expectedAttempt) {
      errors.push(`${matrixJob} part ${partition} cannot be bound to a successful test execution`);
      continue;
    }
    const matchesExecution = (receipt) =>
      receipt &&
      receipt.family === matrixJob &&
      receipt.partition === partition &&
      receipt.sha === context.sha &&
      receipt.runId === context.runId &&
      receipt.attempt === expectedAttempt;

    const output = outputs?.[`part_${partition}`];
    if (output) {
      const receipt = parseReceipt(output);
      if (!matchesExecution(receipt)) {
        errors.push(`${matrixJob} part ${partition} output receipt does not match the successful test execution`);
      }
      continue;
    }

    const matching = receipts.filter((receipt) => matchesExecution(receipt));
    if (matching.length === 0) {
      errors.push(`${matrixJob} part ${partition} receipt for execution attempt ${expectedAttempt} is missing`);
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
      errors.push(...validateSuccessfulTestStep(matrixJob, executionRecordForReceipt(part) ?? part));
    }
    errors.push(...validateMatrixReceipts(matrixJob, needs?.[matrixJob]?.outputs, receipts ?? [], context, parts));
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
      `${matrixJob}: ${parts
        .map(
          (part) =>
            `${part.partition}/${part.conclusion}/attempt ${part.attempt}/receipt ${receiptAttemptForExecution(part) ?? "unbound"}`,
        )
        .join(", ")}`,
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
