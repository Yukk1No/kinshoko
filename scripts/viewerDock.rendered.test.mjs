import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const browser = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

const css = (path) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");
const controls = ["fit", "pixels", "flip", null, "crop", "pin", null, "ground", "inspector"];
const cases = [
  { label: "1024 px at 200%", width: 1024, scale: 2, aside: 280, singleRow: false },
  { label: "872 px at 200%", width: 872, scale: 2, aside: 280, singleRow: false },
  { label: "1440 px at 200%", width: 1440, scale: 2, aside: 280, singleRow: true },
  { label: "1024 px at 100%", width: 1024, scale: 1, aside: 280, singleRow: true },
];

function render() {
  const markup = `<section class="viewer"><div class="viewer-stage">
    <div class="viewer-dock"><div class="k-dock" role="toolbar">${controls
      .map((id) =>
        id
          ? `<div class="k-dock-cell" data-dock-id="${id}"><button class="k-dock-item" aria-label="${id}"></button></div>`
          : '<span class="k-dock-sep" aria-hidden="true"></span>',
      )
      .join("")}</div></div>
    </div></section>`;
  const html = `<!doctype html><meta charset="utf-8"><style>
    @layer tokens, base, ui, feature;
    @layer tokens { ${css("src/styles/tokens.css")} }
    @layer base { ${css("src/styles/base.css")} }
    @layer ui { ${css("src/ui/ui-dock.css")} }
    @layer feature { ${css("src/viewer/viewer.css")} }
    .stage-fixture { position: relative; height: 300px; margin-left: 56px; }
    </style>${cases
      .map(
        ({ width, scale, aside }) =>
          `<div style="zoom:${scale}"><div class="stage-fixture" style="width:${width / scale - 56 - aside}px">${markup}</div></div>`,
      )
      .join("")}
    <pre id="geometry"></pre>
    <script>
      const rect = (element) => element.getBoundingClientRect().toJSON();
      const results = [...document.querySelectorAll(".viewer-stage")].map((stage) => ({
        stage: rect(stage),
        dock: rect(stage.querySelector(".k-dock")),
        buttons: [...stage.querySelectorAll(".k-dock-item")].map((button) => ({
          id: button.getAttribute("aria-label"), ...rect(button),
        })),
      }));
      document.getElementById("geometry").textContent = JSON.stringify(results);
    </script>`;
  const profile = mkdtempSync(join(tmpdir(), "kinshoko-viewer-dock-"));
  try {
    const fixture = join(profile, "viewer.html");
    writeFileSync(fixture, html);
    const dom = execFileSync(
      browser,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--no-first-run",
        "--disable-extensions",
        `--user-data-dir=${profile}`,
        "--window-size=1440,800",
        "--dump-dom",
        pathToFileURL(fixture).href,
      ],
      { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] },
    );
    return JSON.parse(dom.match(/<pre id="geometry">(.*?)<\/pre>/)?.[1] ?? "null");
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Edge helper processes can briefly hold profile files after the browser exits.
    }
  }
}

describe.skipIf(!browser)("viewer dock rendered geometry", () => {
  let measurements;
  it.each(cases)("contains all seven controls $label", ({ label, scale, singleRow }) => {
    measurements ??= render();
    const { stage, dock, buttons } = measurements[cases.findIndex((entry) => entry.label === label)];
    expect(buttons).toHaveLength(7);
    const clipped = buttons
      .map(({ id, left, right }) => ({ id, inset: Math.min(left - stage.left, stage.right - right) }))
      .filter(({ inset }) => inset < 0);
    expect(clipped).toEqual([]);
    for (const button of buttons) {
      expect(button.left).toBeGreaterThanOrEqual(dock.left);
      expect(button.right).toBeLessThanOrEqual(dock.right);
      expect(button.top).toBeGreaterThanOrEqual(Math.max(stage.top, dock.top));
      expect(button.bottom).toBeLessThanOrEqual(Math.min(stage.bottom, dock.bottom));
      expect([button.width, button.height]).toEqual([40 * scale, 40 * scale]);
    }
    if (singleRow) {
      expect(new Set(buttons.map((button) => button.top)).size).toBe(1);
      expect(dock.width).toBe(334 * scale);
    }
  });
});
