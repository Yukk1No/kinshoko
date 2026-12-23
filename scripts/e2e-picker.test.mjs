import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

// 真机脚本共用的选图库驱动有一份不开应用的单元测试（e2e/lib/picker.test.mjs，Node 自带的测试运行器）。
// vitest 只收 src/ 与 scripts/，在这里转一道，npm run check 与 CI 的前端测试就都会跑到它。
const ROOT = join(import.meta.dirname, "..");

it("选图库驱动的单元测试全部通过", () => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "e2e/lib/picker.test.mjs"], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
  // 一条没跑也会以 0 退出：读数要对得上。
  expect(Number(/^# pass (\d+)$/m.exec(run.stdout)?.[1] ?? 0)).toBeGreaterThan(0);
}, 60_000);
