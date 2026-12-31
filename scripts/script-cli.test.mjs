import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let cwd;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "kinshoko cli-"));
  for (const dir of ["src", "src-tauri/src", "crates"]) mkdirSync(join(cwd, dir), { recursive: true });
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function run(script, ...args) {
  return spawnSync(process.execPath, [resolve("scripts", script), ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      TMPDIR: cwd,
      TMP: cwd,
      TEMP: cwd,
      GITHUB_ACTIONS: "false",
      KINSHOKO_CAPTURE_TIMING_OUTPUT: cwd,
    },
  });
}

it("reports new lines in non-ASCII paths with spaces even without Git prefixes", () => {
  const git = (...args) => execFileSync("git", args, { cwd });
  git("init", "-q");
  git("config", "diff.noprefix", "true");
  git("-c", "user.name=test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-qm", "base");
  writeFileSync(join(cwd, "src", "页面 A.ts"), 'const a = "打开";');
  git("add", "src");
  const result = run("check-hardcoded-text.mjs", "--mode", "fail", "--diff-base", "HEAD");
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("src/页面 A.ts:1（新增）");
});

it("fails if a scan root is missing", () => {
  rmSync(join(cwd, "crates"), { recursive: true });
  const result = run("check-hardcoded-text.mjs");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("crates");
});

it("cleans up the capture workspace when copying the application fails", () => {
  const result = run("perf/capture-timing.mjs", "missing.exe", "edge.exe");
  expect(result.stderr).toContain("missing.exe");
  expect(readdirSync(cwd).filter((name) => name.startsWith("kinshoko-capture-timing-"))).toEqual([]);
});
