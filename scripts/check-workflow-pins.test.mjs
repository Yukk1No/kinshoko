import { describe, expect, it } from "vitest";
import { checkRepoWorkflows, checkWorkflowContent } from "./check-workflow-pins.mjs";

const VALID_SHA = "11d5960a326750d5838078e36cf38b85af677262";

describe("checkWorkflowContent", () => {
  it("accepts external actions pinned to a 40-char commit SHA with version comments", () => {
    const yml = [
      "steps:",
      `  - uses: actions/checkout@${VALID_SHA} # v4.4.0`,
      `  - name: Restore cache`,
      `    uses: actions/cache/restore@${VALID_SHA} # v4.3.0`,
      `  - uses: "./.github/actions/tauri-nsis"`,
      `  - uses: ./.github/workflows/ci-app.yml`,
    ].join("\n");

    expect(checkWorkflowContent(".github/workflows/test.yml", yml)).toEqual([]);
  });

  it("rejects floating tags, branch names, and short SHAs", () => {
    const yml = [
      "steps:",
      "  - uses: actions/checkout@v4",
      "  - uses: dtolnay/rust-toolchain@master",
      "  - uses: Swatinem/rust-cache@d1527c8f67ef",
    ].join("\n");

    const violations = checkWorkflowContent(".github/workflows/test.yml", yml);
    expect(violations).toHaveLength(3);
    expect(violations[0]).toContain(":2:");
    expect(violations[1]).toContain(":3:");
    expect(violations[2]).toContain(":4:");
  });

  it("ignores uses: lines inside run block scalars", () => {
    const yml = ["steps:", "  - name: Print example", "    run: |", "      echo 'uses: actions/checkout@v4'"].join(
      "\n",
    );

    expect(checkWorkflowContent(".github/workflows/test.yml", yml)).toEqual([]);
  });

  it("accepts cargo install --git with --rev <40-hex-sha> and --locked", () => {
    const yml = [
      "steps:",
      "  - name: Install tool",
      "    run: |",
      `      cargo install --git https://github.com/chippers/msedgedriver-tool --rev ${VALID_SHA} --locked`,
    ].join("\n");

    expect(checkWorkflowContent(".github/workflows/test.yml", yml)).toEqual([]);
  });

  it("rejects cargo install --git missing --rev or --locked", () => {
    const yml = [
      "steps:",
      "  - name: Install tool",
      "    run: |",
      "      cargo install --git https://github.com/chippers/msedgedriver-tool",
      `      cargo install --git https://github.com/chippers/msedgedriver-tool --rev ${VALID_SHA}`,
      "      cargo install --git https://github.com/chippers/msedgedriver-tool --locked",
      "      cargo install --git https://github.com/chippers/msedgedriver-tool --rev main --locked",
    ].join("\n");

    const violations = checkWorkflowContent(".github/workflows/test.yml", yml);
    expect(violations).toHaveLength(4);
    expect(violations[0]).toContain("--rev <40-hex-sha> and --locked");
    expect(violations[1]).toContain("--locked");
    expect(violations[2]).toContain("--rev <40-hex-sha>");
    expect(violations[3]).toContain("--rev <40-hex-sha>");
  });

  it("passes on all repository workflows and composite actions", () => {
    expect(checkRepoWorkflows()).toEqual([]);
  });
});
