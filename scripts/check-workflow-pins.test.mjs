import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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

  it("checks a uses: that follows a block scalar on the step's first key", () => {
    const yml = [
      "steps:",
      "  - if: >-",
      "      github.event_name == 'push' &&",
      "      github.ref == 'refs/heads/main'",
      "    uses: actions/checkout@v4",
      "  - name: |",
      "      Checkout",
      `    uses: actions/checkout@${VALID_SHA} # v4.4.0`,
      "  - if: |2-",
      "      always()",
      "    uses: actions/cache@v4",
    ].join("\n");

    const violations = checkWorkflowContent(".github/workflows/test.yml", yml);
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain(":5: external uses 'actions/checkout@v4'");
    expect(violations[1]).toContain(":11: external uses 'actions/cache@v4'");
  });

  it.each([
    ["quoted key", ['  - "uses": actions/checkout@v4']],
    ["space before the colon", ["  - uses : actions/checkout@v4"]],
    ["flow mapping", ["  - { name: Checkout, uses: actions/checkout@v4 }"]],
    ["value on the next line", ["  - uses:", "      actions/checkout@v4"]],
    ["block scalar value", ["  - uses: >-", "      actions/checkout@v4"]],
    ["anchor", ["  - uses: &checkout actions/checkout@v4"]],
  ])("rejects an unpinned uses: written as a %s", (_form, step) => {
    const violations = checkWorkflowContent(".github/workflows/test.yml", ["steps:", ...step].join("\n"));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(":2:");
  });

  it("checks a uses: written as an explicit key, with its value on the next line", () => {
    const step = (ref) => ["steps:", "  - ? uses", `    : actions/checkout@${ref}`].join("\n");

    const violations = checkWorkflowContent(".github/workflows/test.yml", step("v4"));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(":2: external uses 'actions/checkout@v4'");
    expect(checkWorkflowContent(".github/workflows/test.yml", step(VALID_SHA))).toEqual([]);
  });

  it("ignores uses: in names and in an action's own inputs", () => {
    const yml = [
      "steps:",
      '  - name: "Explain uses: actions/checkout@v4"',
      "  - name: 'Checkout, uses: actions/checkout@v4'",
      `    uses: actions/checkout@${VALID_SHA}`,
      "    with:",
      "      uses: v4",
    ].join("\n");

    expect(checkWorkflowContent(".github/workflows/test.yml", yml)).toEqual([]);
  });

  it("reports a file that is not valid YAML", () => {
    const violations = checkWorkflowContent(".github/workflows/test.yml", "steps:\n  - { uses: actions/checkout@v4");
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(".github/workflows/test.yml:");
  });

  it("accepts a docker image pinned by digest and rejects one pinned by tag", () => {
    const yml = ["steps:", `  - uses: docker://alpine@sha256:${"a".repeat(64)}`, "  - uses: docker://alpine:3.20"].join(
      "\n",
    );

    const violations = checkWorkflowContent(".github/workflows/test.yml", yml);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(":3:");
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

  it("reads a cargo install --git command that spans several lines", () => {
    const yml = [
      "steps:",
      "  - shell: pwsh",
      "    run: |",
      "      cargo install `",
      "        --git https://github.com/chippers/msedgedriver-tool",
      "  - run: >-",
      "      cargo install",
      "      --git https://github.com/chippers/msedgedriver-tool",
      "  - run: >-",
      "      cargo install",
      "      --git https://github.com/chippers/msedgedriver-tool",
      `      --rev ${VALID_SHA} --locked`,
    ].join("\n");

    const violations = checkWorkflowContent(".github/workflows/test.yml", yml);
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain(":4:");
    expect(violations[1]).toContain(":7:");
  });

  const GIT = "cargo install --git https://github.com/chippers/msedgedriver-tool";
  const run = (...lines) => ["steps:", "  - run: |", ...lines.map((line) => `      ${line}`)].join("\n");

  it.each([
    ["in a comment on the same line", [`${GIT} # --rev ${VALID_SHA} --locked`]],
    ["in a comment on the next line", [GIT, `# --rev ${VALID_SHA} --locked`]],
    ["after --", [`${GIT} -- --rev ${VALID_SHA} --locked`]],
    ["on another command", [`${GIT} && cargo build --rev ${VALID_SHA} --locked`]],
    ["inside another argument", [`${GIT} --root "x --rev ${VALID_SHA} --locked"`]],
  ])("does not count --rev and --locked written %s", (_place, lines) => {
    const violations = checkWorkflowContent(".github/workflows/test.yml", run(...lines));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(":3: 'cargo install --git' must specify --rev <40-hex-sha> and --locked");
  });

  it("reads cargo and install folded onto separate lines", () => {
    const yml = ["steps:", "  - run: >-", "      cargo", "      install", "      --git https://example.com/tool"].join(
      "\n",
    );

    const violations = checkWorkflowContent(".github/workflows/test.yml", yml);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(":3:");
  });

  it.each([
    ["the whole command quoted", `bash -c "${GIT} --rev ${VALID_SHA} --locked"`],
    ["a quoted SHA", `${GIT} --rev "${VALID_SHA}" --locked`],
    ["a command that only prints it", `echo "${GIT}"`],
  ])("accepts %s", (_form, line) => {
    expect(checkWorkflowContent(".github/workflows/test.yml", run(line))).toEqual([]);
  });

  it("rejects an unpinned command quoted for another shell", () => {
    expect(checkWorkflowContent(".github/workflows/test.yml", run(`bash -c "${GIT}"`))).toHaveLength(1);
  });
});

describe("checkRepoWorkflows", () => {
  let root;
  const repo = (files) => {
    root = mkdtempSync(join(tmpdir(), "kinshoko-pins-"));
    for (const [path, lines] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), lines.join("\n"));
    }
    return root;
  };
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  const composite = (uses) => ["runs:", "  using: composite", "  steps:", `    - uses: ${uses}`];

  it("checks local actions under .github/actions, used or not", () => {
    const violations = checkRepoWorkflows(
      repo({
        ".github/workflows/ci.yml": ["steps:", "  - uses: ./.github/actions/used"],
        ".github/actions/used/action.yml": composite("actions/cache/restore@v4"),
        ".github/actions/nested/unused/action.yaml": composite("actions/cache/save@v4"),
      }),
    );
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain(".github/actions/nested/unused/action.yaml:4:");
    expect(violations[1]).toContain(".github/actions/used/action.yml:4:");
  });

  it("follows local actions kept outside .github/actions, through other local actions", () => {
    const violations = checkRepoWorkflows(
      repo({
        ".github/workflows/ci.yml": ["steps:", "  - uses: ./tools/setup"],
        "tools/setup/action.yml": composite("./tools/inner"),
        "tools/inner/action.yaml": composite("actions/setup-node@v4"),
      }),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("tools/inner/action.yaml:4: external uses 'actions/setup-node@v4'");
  });

  it("reports a local action whose definition is not in the repository", () => {
    const violations = checkRepoWorkflows(
      repo({ ".github/workflows/ci.yml": ["steps:", "  - uses: ./tools/missing"] }),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(".github/workflows/ci.yml:2:");
    expect(violations[0]).toContain("./tools/missing");
  });

  it("passes on all repository workflows and composite actions", () => {
    expect(checkRepoWorkflows()).toEqual([]);
  });
});
