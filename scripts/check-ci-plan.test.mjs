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
        expects_matrix: String(plan.expectedJobs.some((job) => ["frontend-test", "rust"].includes(job))),
        frontend_static_needs_build: String(
          plan.expectedJobs.includes("frontend-test") && !plan.expectedJobs.includes("rust"),
        ),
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
        conclusion,
        name: `${family}（${index + 1}/3）`,
        started: "2026-01-01T00:00:00Z",
        completed: "2026-01-01T00:00:00Z",
        testStep: {
          status: "completed",
          conclusion,
          started: "2026-01-01T00:00:00Z",
          completed: "2026-01-01T00:00:00Z",
        },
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
    expect(result.errors.join("\n")).toContain("frontend-test part 3 receipt for execution attempt 1 is missing");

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
      "frontend-test part 2 output receipt does not match the successful test execution",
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
  it("测试步骤被跳过时，即使 job 成功也不能变绿", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const parts = conclusions("前端测试");
    parts.set(2, {
      ...parts.get(2),
      testStep: {
        status: "completed",
        conclusion: "skipped",
        started: "2026-01-01T00:00:00Z",
        completed: "2026-01-01T00:00:00Z",
      },
    });
    const result = evaluateGate({
      ...input,
      needs: needsFor(plan),
      matrixConclusions: { ...input.matrixConclusions, "frontend-test": parts },
    });
    expect(result.errors.join("\n")).toContain("frontend-test part 2 test step ended as skipped");
  });

  it("真实重跑的片必须使用新 attempt 的 output 或 artifact 回执", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const execution = (partition, attempt, started, completed) => ({
      partition,
      attempt,
      started,
      completed,
      conclusion: "success",
      name: `前端测试（${partition}/3）`,
      testStep: { status: "completed", conclusion: "success", started, completed },
    });
    const first = execution(2, 1, "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z");
    const rerun = execution(2, 2, "2026-01-01T00:02:00Z", "2026-01-01T00:03:00Z");
    const parts = conclusions("前端测试");
    parts.set(2, { ...rerun, executions: [first, rerun] });
    const matrixConclusions = { ...input.matrixConclusions, "frontend-test": parts };

    const staleOutputNeeds = needsFor(plan);
    const staleOutput = evaluateGate({ ...input, needs: staleOutputNeeds, matrixConclusions });
    expect(staleOutput.errors.join("\n")).toContain(
      "frontend-test part 2 output receipt does not match the successful test execution",
    );

    const artifactNeeds = needsFor(plan);
    delete artifactNeeds["frontend-test"].outputs.part_2;
    const staleArtifact = evaluateGate({
      ...input,
      needs: artifactNeeds,
      matrixConclusions,
      receipts: [parseReceipt(receipt("frontend-test", 2, SHA, RUN_ID, 1))],
    });
    expect(staleArtifact.errors.join("\n")).toContain(
      "frontend-test part 2 receipt for execution attempt 2 is missing",
    );

    const freshArtifact = evaluateGate({
      ...input,
      needs: artifactNeeds,
      matrixConclusions,
      receipts: [parseReceipt(receipt("frontend-test", 2, SHA, RUN_ID, 2))],
    });
    expect(freshArtifact.errors).toEqual([]);
  });

  it("未重跑片被 GitHub 复制成新 attempt 时仍可沿用原执行回执", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const execution = (attempt) => ({
      partition: 2,
      attempt,
      started: "2026-01-01T00:00:00Z",
      completed: "2026-01-01T00:01:00Z",
      conclusion: "success",
      name: "前端测试（2/3）",
      testStep: {
        status: "completed",
        conclusion: "success",
        started: "2026-01-01T00:00:00Z",
        completed: "2026-01-01T00:01:00Z",
      },
    });
    const original = execution(1);
    const copied = execution(2);
    const parts = conclusions("前端测试");
    parts.set(2, { ...copied, executions: [original, copied] });
    const needs = needsFor(plan);
    delete needs["frontend-test"].outputs.part_2;
    const result = evaluateGate({
      ...input,
      needs,
      matrixConclusions: { ...input.matrixConclusions, "frontend-test": parts },
      receipts: [parseReceipt(receipt("frontend-test", 2, SHA, RUN_ID, 1))],
    });
    expect(result.errors).toEqual([]);
  });

  it("整轮重跑后，旧 attempt 的 artifact 不能顶替新执行", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const parts = new Map();
    for (let partition = 1; partition <= 3; partition += 1) {
      const oldExecution = {
        partition,
        attempt: 1,
        started: `2026-01-01T00:0${partition}:00Z`,
        completed: `2026-01-01T00:0${partition}:30Z`,
        conclusion: "success",
        name: `前端测试（${partition}/3）`,
        testStep: {
          status: "completed",
          conclusion: "success",
          started: `2026-01-01T00:0${partition}:00Z`,
          completed: `2026-01-01T00:0${partition}:30Z`,
        },
      };
      const newExecution = {
        ...oldExecution,
        attempt: 2,
        started: `2026-01-01T01:0${partition}:00Z`,
        completed: `2026-01-01T01:0${partition}:30Z`,
        testStep: {
          ...oldExecution.testStep,
          started: `2026-01-01T01:0${partition}:00Z`,
          completed: `2026-01-01T01:0${partition}:30Z`,
        },
      };
      parts.set(partition, { ...newExecution, executions: [oldExecution, newExecution] });
    }
    const needs = needsFor(plan);
    needs["frontend-test"].outputs = {};
    const matrixConclusions = { ...input.matrixConclusions, "frontend-test": parts };
    const stale = evaluateGate({
      ...input,
      needs,
      matrixConclusions,
      receipts: [1, 2, 3].map((partition) => parseReceipt(receipt("frontend-test", partition, SHA, RUN_ID, 1))),
    });
    expect(stale.errors.join("\n")).toContain("frontend-test part 2 receipt for execution attempt 2 is missing");
    const fresh = evaluateGate({
      ...input,
      needs,
      matrixConclusions,
      receipts: [1, 2, 3].map((partition) => parseReceipt(receipt("frontend-test", partition, SHA, RUN_ID, 2))),
    });
    expect(fresh.errors).toEqual([]);
  });

  it("degraded 与前端构建标志必须和封闭计划一致", () => {
    const input = fixture();
    const plan = planFromChanges([input.change("src/pixiv/pixiv.css")], { enabled: true });
    const degraded = needsFor(plan);
    degraded.classify.outputs.degraded = "true";
    expect(evaluateGate({ ...input, needs: degraded }).errors.join("\n")).toContain(
      "degraded plan must be the full candidate plan",
    );

    const badFlag = needsFor(plan);
    badFlag.classify.outputs.frontend_static_needs_build = "false";
    expect(evaluateGate({ ...input, needs: badFlag }).errors.join("\n")).toContain(
      "frontend static build flag does not match the validated execution plan",
    );
  });
});
