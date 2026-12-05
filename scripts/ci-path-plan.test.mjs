import { describe, expect, it } from "vitest";
import { JOBS, outputLines, parseGitDiffRaw, planFromChanges } from "./ci-path-plan.mjs";

const change = (path, status = "M", oldMode = "100644", newMode = "100644") => ({ path, status, oldMode, newMode });
const jobs = (plan) => plan.candidateJobs;

describe("CI 路径分类", () => {
  it("普通前端白名单只跑前端静态、Vitest 与文字检查", () => {
    const plan = planFromChanges(
      [
        change("src/pixiv/pixiv.css"),
        change("src/pixiv/compass/densityTier.ts"),
        change("src/pixiv/compasss/x.test.ts"),
      ],
      { enabled: true },
    );
    expect({ category: plan.category, jobs: jobs(plan), skipped: plan.candidateSkippedJobs }).toEqual({
      category: "frontend",
      jobs: ["frontend-static", "frontend-test", "hardcoded-text"],
      skipped: ["rust-lint", "rust", "rust-render", "workflows", "app", "docs", "probe-guard"],
    });
  });

  it("观察模式即使候选是轻量也预期全部 job 运行", () => {
    const plan = planFromChanges([change("src/pixiv/pixiv.css")], { enabled: false });
    expect(plan.candidateJobs).toEqual(["frontend-static", "frontend-test", "hardcoded-text"]);
    expect(plan.expectedJobs).toEqual([...JOBS]);
    expect(plan.expectedSkippedJobs).toEqual([]);
  });

  it("普通 Rust 白名单跑 Rust、静态、文档检查，不跑前端测试与 Windows", () => {
    const plan = planFromChanges(
      [
        change("crates/kinshoko-core/src/workspace/vocabulary.rs"),
        change("crates/kinshoko-core/tests/new_test.rs", "A", "000000"),
      ],
      { enabled: true },
    );
    expect({ category: plan.category, jobs: jobs(plan) }).toEqual({
      category: "rust",
      jobs: ["frontend-static", "rust-lint", "rust", "rust-render", "hardcoded-text", "docs"],
    });
  });

  it("文档、专用探针与人工探针走各自的轻量集合", () => {
    expect(jobs(planFromChanges([change("docs/adr/x.md", "D", "100644", "000000")], { enabled: true }))).toEqual([
      "docs",
    ]);
    expect(jobs(planFromChanges([change("tools/downscale-probe/src/main.rs")], { enabled: true }))).toEqual(["docs"]);
    expect(jobs(planFromChanges([change("scripts/probe/guard.py")], { enabled: true }))).toEqual([
      "frontend-static",
      "docs",
      "probe-guard",
    ]);
  });

  it("高风险与未知路径一票全量", () => {
    for (const path of [
      "src/bindings/Foo.ts",
      "src-tauri/src/lib.rs",
      ".github/workflows/ci.yml",
      "package.json",
      "src/App.tsx",
      "unknown.txt",
    ]) {
      const plan = planFromChanges([change(path)], { enabled: true });
      expect({ path, category: plan.category, jobs: jobs(plan) }).toEqual({
        path,
        category: "full",
        jobs: [
          "frontend-static",
          "frontend-test",
          "rust-lint",
          "rust",
          "rust-render",
          "hardcoded-text",
          "workflows",
          "app",
          "probe-guard",
        ],
      });
    }
  });

  it("前端与 Rust 混改、前端新增、Rust 删除都全量", () => {
    expect(
      planFromChanges([change("src/pixiv/pixiv.css"), change("crates/kinshoko-core/tests/a.rs")], { enabled: true })
        .category,
    ).toBe("full");
    expect(planFromChanges([change("src/pixiv/new.test.ts", "A", "000000")], { enabled: true }).category).toBe("full");
    expect(
      planFromChanges([change("crates/kinshoko-core/tests/a.rs", "D", "100644", "000000")], { enabled: true }).category,
    ).toBe("full");
  });

  it("重命名、增删同现、符号链接与空清单都有效降级为全量", () => {
    expect(
      planFromChanges([{ ...change("src/pixiv/new.test.ts", "R"), oldPath: "src/pixiv/old.test.ts" }], {
        enabled: true,
      }).degraded,
    ).toBe(true);
    expect(
      planFromChanges([change("docs/a.md", "A", "000000"), change("docs/b.md", "D", "100644", "000000")], {
        enabled: true,
      }).degraded,
    ).toBe(true);
    expect(planFromChanges([change("docs/a.md", "A", "000000", "120000")], { enabled: true }).degraded).toBe(true);
    expect(planFromChanges([], { enabled: true }).degraded).toBe(true);
  });

  it("push 与手动触发直接全量", () => {
    for (const eventName of ["push", "workflow_dispatch", "merge_group"]) {
      expect(planFromChanges([], { eventName, enabled: true }).candidateJobs).toHaveLength(9);
    }
  });

  it("解析 git diff --raw -z，包括重命名的两个路径", () => {
    const raw = ":100644 100644 aaa bbb M\0src/a.ts\0:100644 100644 ccc ddd R100\0src/old.ts\0src/new.ts\0";
    expect(parseGitDiffRaw(raw)).toEqual([
      { oldMode: "100644", newMode: "100644", status: "M", path: "src/a.ts" },
      { oldMode: "100644", newMode: "100644", status: "R", oldPath: "src/old.ts", path: "src/new.ts" },
    ]);
  });
  it("缺终止符的 raw diff 视为坏输入，半条路径不会误入白名单", () => {
    expect(parseGitDiffRaw("")).toEqual([]);
    expect(() => parseGitDiffRaw(":100644 100644 aaa bbb M\0src/pixiv/pixiv.css")).toThrow("missing terminating NUL");
    expect(() => parseGitDiffRaw(":100644 100644 aaa bbb")).toThrow("missing terminating NUL");

    const halfPath = parseGitDiffRaw(":100644 100644 aaa bbb M\0src/pixiv/pixiv\0");
    expect(planFromChanges(halfPath, { enabled: true }).category).toBe("full");
  });

  it("分类原因摘要限制字节数并保留总数", () => {
    const changes = Array.from({ length: 3498 }, (_, index) => change(`unknown/path-${index}.txt`));
    const plan = planFromChanges(changes, { enabled: true });
    const line = outputLines(plan).find((candidate) => candidate.startsWith("reasons="));
    const json = line.slice("reasons=".length);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(8192);
    expect(json).toContain("共 3498 条原因");
  });
});
