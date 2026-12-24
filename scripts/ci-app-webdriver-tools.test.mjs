import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const hasPwsh = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"]).status === 0;

/** 取 ci-app.yml 里“安装 WebDriver 工具”那一步的脚本。 */
function installScript() {
  const lines = readFileSync(".github/workflows/ci-app.yml", "utf8").split(/\r?\n/);
  const run = lines.indexOf("        run: |", lines.indexOf("      - name: 安装 WebDriver 工具"));
  const rest = lines.slice(run + 1);
  const end = rest.findIndex((line) => line.trim() !== "" && !line.startsWith("          "));
  return rest.slice(0, end).join("\n");
}

// 本机没有 pwsh 时跳过；CI 的 runner 自带，缺了就该失败。
describe.skipIf(!hasPwsh && !process.env.CI)("安装 WebDriver 工具", () => {
  let dir;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** 每条外部命令都换成替身：第 failAt 条以 7 退出，其余成功，缓存里的旧工具也就总能跑起来。 */
  function runStep(failAt) {
    dir = mkdtempSync(join(tmpdir(), "kinshoko-webdriver-tools-"));
    const log = join(dir, "calls.log");
    const stub = join(dir, "stub.mjs");
    writeFileSync(
      stub,
      `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const log = ${JSON.stringify(log)};
appendFileSync(log, process.argv.slice(2).join(" ") + "\\n");
process.exit(readFileSync(log, "utf8").trim().split("\\n").length === ${failAt} ? 7 : 0);`,
    );
    // GitHub Actions 对 pwsh 步骤的包装：开头设 stop，结尾只看最后一条命令的退出码。
    const script = [
      "$ErrorActionPreference = 'stop'",
      `function cargo { & node '${stub}' cargo @args }`,
      `function msedgedriver-tool { & node '${stub}' msedgedriver-tool @args }`,
      installScript(),
      "if ((Test-Path -LiteralPath variable:\\LASTEXITCODE)) { exit $LASTEXITCODE }",
    ].join("\n");
    const file = join(dir, "step.ps1");
    writeFileSync(file, script);
    const { status } = spawnSync("pwsh", ["-NoProfile", "-Command", `. '${file}'`], { encoding: "utf8" });
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return { ok: status === 0, calls: calls.map((call) => call.split(" ").slice(0, 3).join(" ")) };
  }

  const all = ["cargo install tauri-driver", "cargo install --git", "msedgedriver-tool"];

  it("都成功时依次装好两个工具并下载驱动", { timeout: 30_000 }, () => {
    expect(runStep(0)).toEqual({ ok: true, calls: all });
  });

  it.each([1, 2, 3])("第 %i 条命令失败就停下，不拿缓存里的旧工具继续", { timeout: 30_000 }, (failAt) => {
    expect(runStep(failAt)).toEqual({ ok: false, calls: all.slice(0, failAt) });
  });
});
