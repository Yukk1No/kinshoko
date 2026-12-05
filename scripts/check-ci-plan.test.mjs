import { describe, expect, it } from "vitest";
import { evaluateGate, latestMatrixConclusions, parseReceipt } from "./check-ci-plan.mjs";
import { JOBS, planFromChanges } from "./ci-path-plan.mjs";

const SHA = "a".repeat(40);
const RUN_ID = "12345";
const receipt = (family, partition, sha = SHA, runId = RUN_ID, attempt = 1) =>
  `${family}|${sha}|${runId}|${attempt}|${partition}`;
const matrixOutputs = (family) =>
  Object.fromEntries([1, 2, 3].map((partition) => [`part_${partition}`, receipt(family, partition)]));

function needsFor(plan) {
  const needs = {
    classify: {
      result: "success",
      outputs: {
        schema_version: "1",
        category: plan.category,
        categories: plan.categories.join(","),
        degraded: String(plan.degraded),
        reasons: JSON.stringify(plan.reasons),
        candidate_jobs: plan.candidateJobs.join(","),
        candidate_skipped_jobs: plan.candidateSkippedJobs.join(","),
        expected_jobs: plan.expectedJobs.join(","),
        expected_skipped_jobs: plan.expectedSkippedJobs.join(","),
      },
    },
  };
  for (const job of JOBS) {
    needs[job] = { result: plan.expectedJobs.includes(job) ? "success" : "skipped", outputs: {} };
  }
  for (const matrixJob of ["frontend-test", "rust"]) {
    if (plan.expectedJobs.includes(matrixJob)) needs[matrixJob].outputs = matrixOutputs(matrixJob);
  }
  return needs;
}

function conclusions(family, conclusions = ["success", "success", "success"]) {
  return new Map(
    conclusions.map((conclusion, index) => [
      index + 1,
      {
        partition: index + 1,
        attempt: 1,
        completed: "2026-01-01T00:00:00Z",
        conclusion,
        name: `${family}（${index + 1}/3）`,
      },
    ]),
  );
}

function fixture(enabled = true) {
  const change = (path) => ({ path, status: "M", oldMode: "100644", newMode: "100644" });
  return {
    matrixConclusions: {
      "frontend-test": conclusions("前端测试"),
      rust: conclusions("Rust 测试"),
    },
    receipts: [],
    context: { sha: SHA, runId: RUN_ID, cancelled: false },
    enabled,
    change,
  };
}

describe("CI 汇总门禁", () => {
  it("有效的普通前端计划在启用跳过时变绿", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const result = evaluateGate({ ...input, needs: needsFor(plan) });
    expect(result.errors).toEqual([]);
  });

  it("缺矩阵片、片失败和错误 SHA 回执都变红并点名", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const needs = needsFor(plan);
    delete needs["frontend-test"].outputs.part_3;
    let result = evaluateGate({ ...input, needs });
    expect(result.errors.join("\n")).toContain("frontend-test part 3 receipt is missing");

    result = evaluateGate({
      ...input,
      needs: needsFor(plan),
      matrixConclusions: {
        ...input.matrixConclusions,
        "frontend-test": conclusions("前端测试", ["success", "failure", "success"]),
      },
    });
    expect(result.errors.join("\n")).toContain("frontend-test part 2 latest conclusion is failure");

    const badNeeds = needsFor(plan);
    badNeeds["frontend-test"].outputs.part_2 = receipt("frontend-test", 2, "b".repeat(40));
    result = evaluateGate({ ...input, needs: badNeeds });
    expect(result.errors.join("\n")).toContain(
      "frontend-test part 2 has a malformed, wrong-SHA, or wrong-run output receipt",
    );
  });

  it("预期项意外跳过、未选项实际运行和取消都不能变绿", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const skipped = needsFor(plan);
    skipped["frontend-static"].result = "skipped";
    expect(evaluateGate({ ...input, needs: skipped }).errors.join("\n")).toContain(
      "frontend-static was expected to run but ended as skipped",
    );

    const ran = needsFor(plan);
    ran.app.result = "success";
    expect(evaluateGate({ ...input, needs: ran }).errors.join("\n")).toContain(
      "app was expected to skip but ended as success",
    );

    expect(
      evaluateGate({ ...input, needs: needsFor(plan), context: { ...input.context, cancelled: true } }).errors,
    ).toContain("the workflow was cancelled");
  });

  it("拼错类别、空计划与未知 job ID 都变红", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const bad = needsFor(plan);
    bad.classify.outputs.category = "docc";
    expect(evaluateGate({ ...input, needs: bad }).errors.join("\n")).toContain("bad category");

    const empty = needsFor(plan);
    empty.classify.outputs.expected_jobs = "";
    expect(evaluateGate({ ...input, needs: empty }).errors.join("\n")).toContain("expected job list is empty");

    const unknown = needsFor(plan);
    unknown.classify.outputs.expected_jobs = `${plan.expectedJobs.join(",")},not-a-job`;
    expect(evaluateGate({ ...input, needs: unknown }).errors.join("\n")).toContain(
      "expected job list is empty, malformed, or contains an unknown job",
    );
  });

  it("部分重跑按每片最新 attempt 取结论", () => {
    const jobs = [
      { name: "前端测试（1/3）", run_attempt: 1, completed_at: "1", conclusion: "success" },
      { name: "前端测试（2/3）", run_attempt: 1, completed_at: "1", conclusion: "failure" },
      { name: "前端测试（3/3）", run_attempt: 1, completed_at: "1", conclusion: "success" },
      { name: "前端测试（2/3）", run_attempt: 2, completed_at: "2", conclusion: "success" },
    ];
    const latest = latestMatrixConclusions(jobs, "frontend-test");
    expect([...latest.values()].map((part) => [part.partition, part.attempt, part.conclusion])).toEqual([
      [1, 1, "success"],
      [2, 2, "success"],
      [3, 1, "success"],
    ]);
  });

  it("回执格式封闭", () => {
    expect(parseReceipt(receipt("rust", 2))).toMatchObject({ family: "rust", partition: 2, attempt: 1 });
    expect(parseReceipt("rust|bad|123|1|2")).toBeNull();
    expect(parseReceipt("rust|".repeat(5))).toBeNull();
  });
});
