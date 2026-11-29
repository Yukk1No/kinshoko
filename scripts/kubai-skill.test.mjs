import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMMIT, targetDir } from "./kubai-skill.mjs";

describe("kubai-skill", () => {
  it("installs for Claude Code by default and for Codex on request", () => {
    expect(targetDir([])).toMatch(new RegExp(`${join(".claude", "skills", "kubai-icons").replaceAll("\\", "\\\\")}$`));
    expect(targetDir(["--agent", "codex"])).toMatch(
      new RegExp(`${join(".agents", "skills", "kubai-icons").replaceAll("\\", "\\\\")}$`),
    );
  });

  it("rejects an unknown agent", () => {
    expect(() => targetDir(["--agent", "cursor"])).toThrow(/claude or codex/);
  });

  it("pins a full commit", () => {
    expect(COMMIT).toMatch(/^[0-9a-f]{40}$/);
  });
});
