import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import en from "../src/i18n/locales/en/common";
import enInspector from "../src/i18n/locales/en/inspector";
import zh from "../src/i18n/locales/zh-CN/common";
import zhInspector from "../src/i18n/locales/zh-CN/inspector";

const browser = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

const css = (path) =>
  readFileSync(resolve(import.meta.dirname, "..", path), "utf8").replaceAll(/url\("\/fonts\/(.*?)"\)/g, (_, font) => {
    const data = readFileSync(resolve(import.meta.dirname, "../public/fonts", font)).toString("base64");
    return `url("data:font/woff2;base64,${data}")`;
  });

const cases = [
  {
    name: "English, 640px at 200%",
    lang: "en",
    width: 160,
    labels: en.rating,
    title: enInspector.rating.title,
    allowStacked: true,
  },
  { name: "English, 872px at 200%", lang: "en", width: 218, labels: en.rating, title: enInspector.rating.title },
  { name: "English, 800px at 175%", lang: "en", width: 228, labels: en.rating, title: enInspector.rating.title },
  { name: "Chinese, 872px at 200%", lang: "zh-CN", width: 218, labels: zh.rating, title: zhInspector.rating.title },
  {
    name: "English, wide at 100%",
    lang: "en",
    width: 360,
    labels: en.rating,
    title: enInspector.rating.title,
    singleRow: true,
  },
];

function measure() {
  const row = document.querySelector(".insp-prop.is-rating");
  const title = row.querySelector("dt").getBoundingClientRect();
  const track = row.querySelector(".insp-rate").getBoundingClientRect();
  const options = [...row.querySelectorAll(".k-seg-item")].map((option) => {
    const label = option.querySelector(".k-label");
    const range = document.createRange();
    range.selectNodeContents(label);
    const text = range.getBoundingClientRect();
    const clip = label.getBoundingClientRect();
    const button = option.getBoundingClientRect();
    const icon = option.querySelector("svg")?.getBoundingClientRect();
    const inside = (inner, outer) => inner.left >= outer.left - 0.02 && inner.right <= outer.right + 0.02;
    return {
      text: label.textContent,
      textWidth: text.width,
      labelWidth: clip.width,
      buttonWidth: button.width,
      fits: inside(text, clip) && inside(button, track) && (!icon || inside(icon, button)),
      top: button.top,
    };
  });
  return {
    trackWidth: track.width,
    besideTitle: title.right <= track.left && title.top === track.top,
    belowTitle: title.bottom <= track.top && Math.abs(title.left - track.left) < 0.02,
    rows: new Set(options.map(({ top }) => top)).size,
    options,
  };
}

async function render({ width, lang, labels, title }) {
  const profile = mkdtempSync(join(tmpdir(), "kinshoko-inspector-rating-"));
  try {
    const page = join(profile, "rating.html");
    writeFileSync(
      join(profile, "rating.css"),
      `
      @layer tokens, base, ui, feature;
      @layer tokens { ${css("src/styles/tokens.css")} ${css("src/styles/tokens-materials.css")} }
      @layer base { ${css("src/styles/base.css")} }
      @layer ui { ${css("src/ui/ui.css")} }
      @layer feature { ${css("src/shell/inspector.css")} }
      .insp-body { overflow-y: scroll; }`,
    );
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="rating.css"><pre id="geometry"></pre>
        <section class="inspector" lang="${lang}" style="--inspector-width:${width}px">
          <div class="insp-body"><dl class="insp-props k-tags">
            <div class="insp-prop is-rating"><dt>${title}</dt><dd>
              <div class="insp-rate-slot"><div class="k-seg insp-rate">
                ${Object.values(labels)
                  .map(
                    (label, index) => `
                  <button class="k-seg-item">
                    ${index === 2 ? '<svg width="12" height="12" aria-hidden="true"></svg>' : ""}
                    <span class="k-label">${label}</span>
                  </button>`,
                  )
                  .join("")}
              </div></div>
            </dd></div>
          </dl></div>
        </section>
      <script>
        document.fonts.ready.then(() => {
          document.getElementById("geometry").textContent = JSON.stringify((${measure})());
        });
      </script>`,
    );
    const { stdout } = await promisify(execFile)(
      browser,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--no-first-run",
        "--disable-extensions",
        "--virtual-time-budget=3000",
        `--user-data-dir=${profile}`,
        "--dump-dom",
        pathToFileURL(page).href,
      ],
      { timeout: 45000 },
    );
    const geometry = stdout.match(/<pre id="geometry">(.+?)<\/pre>/)?.[1];
    if (!geometry) throw new Error("Missing rating geometry from headless browser");
    return JSON.parse(geometry);
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Edge helper processes can briefly hold profile files after the browser exits.
    }
  }
}

describe.skipIf(!browser)("Details rating rendered geometry", () => {
  it.each(cases)("shows the row label and each full option: $name", { timeout: 60000 }, async (scenario) => {
    const { options, besideTitle, belowTitle, rows, trackWidth } = await render(scenario);
    expect(besideTitle || (scenario.allowStacked && belowTitle)).toBe(true);
    expect(options.map(({ text }) => text)).toEqual(Object.values(scenario.labels));
    expect(
      options.filter(({ fits }) => !fits),
      `rating track width: ${trackWidth}px`,
    ).toEqual([]);
    if (scenario.singleRow) expect(rows).toBe(1);
  });
});
