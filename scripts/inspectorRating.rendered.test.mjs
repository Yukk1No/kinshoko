import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import en from "../src/i18n/locales/en/common";
import enInspector from "../src/i18n/locales/en/inspector";
import enTags from "../src/i18n/locales/en/tags";
import zh from "../src/i18n/locales/zh-CN/common";
import zhInspector from "../src/i18n/locales/zh-CN/inspector";
import zhTags from "../src/i18n/locales/zh-CN/tags";
import { fitRatingLayout, observeRatingLayout } from "../src/library/ratingLayout";
import { browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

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
  {
    name: "English, 832px at 200% with a Character tag",
    lang: "en",
    width: 208,
    labels: en.rating,
    title: enInspector.rating.title,
    tags: [enTags.namespaceOption.character],
    allowStacked: true,
  },
  {
    name: "English, 872px at 200% with all property tags",
    lang: "en",
    width: 218,
    labels: en.rating,
    title: enInspector.rating.title,
    tags: [enTags.namespaceOption.artist, enTags.namespaceOption.character, enTags.namespaceOption.work],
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
  const heading = row.querySelector("dt");
  const title = heading.getBoundingClientRect();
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
    title: title.width > 0 && title.height > 0 ? heading.textContent : "",
    besideTitle: title.right <= track.left && title.top === track.top,
    belowTitle: title.bottom <= track.top && Math.abs(title.left - track.left) < 0.02,
    rows: new Set(options.map(({ top }) => top)).size,
    options,
  };
}

function sweep(measure, name, fitRatingLayout) {
  const inspector = document.querySelector(".inspector");
  const rating = document.querySelector(".insp-prop.is-rating");
  const options = [...document.querySelectorAll(".k-seg-item")];
  const star = options[2].querySelector("svg");
  const tagRows = [...document.querySelectorAll(".insp-prop:not(.is-rating)")];
  const failures = [];
  for (const tags of [[], [0], [1], [2], [0, 1, 2]]) {
    for (const [index, row] of tagRows.entries()) row.style.display = tags.includes(index) ? "" : "none";
    for (const [index, option] of options.entries()) {
      option.prepend(star);
      for (let width = 160; width <= 360; width += 2) {
        inspector.style.setProperty("--inspector-width", `${width}px`);
        fitRatingLayout(rating);
        const { title, besideTitle, belowTitle, options: measured } = measure();
        const clipped = measured.filter(({ fits }) => !fits).map(({ text }) => text);
        if (title !== name || !(besideTitle || belowTitle) || clipped.length)
          failures.push({ width, tags, star: index, clipped });
      }
    }
  }
  return { failureCount: failures.length, firstFailures: failures.slice(0, 8) };
}

function measureReflows(fitRatingLayout) {
  const row = document.querySelector(".insp-prop.is-rating");
  const body = row.closest(".insp-body");
  const title = row.querySelector("dt");
  const track = row.querySelector(".insp-rate");
  return Array.from({ length: 6 }, () => {
    fitRatingLayout(row);
    return {
      stacked: title.getBoundingClientRect().bottom <= track.getBoundingClientRect().top,
      contentWidth: row.getBoundingClientRect().width,
      scrolls: body.scrollHeight > body.clientHeight,
    };
  });
}

async function render({ width, lang, labels, title, tags = [], sweepWidths = false, inspectorHeight }) {
  const styles = `
      @layer tokens, base, ui, feature;
      @layer tokens { ${css("src/styles/tokens.css")} ${css("src/styles/tokens-materials.css")} }
      @layer base { ${css("src/styles/base.css")} }
      @layer ui { ${css("src/ui/ui.css")} }
      @layer feature { ${css("src/shell/inspector.css")} }
      ${inspectorHeight ? `.inspector { height: ${inspectorHeight}px; }` : ".insp-body { overflow-y: scroll; }"}`;
  const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="rating.css"><pre id="geometry"></pre>
        <section class="inspector" lang="${lang}" style="--inspector-width:${width}px">
          <div class="insp-body"><dl class="insp-props k-tags">
            ${tags.map((tag) => `<div class="insp-prop"><dt>${tag}</dt><dd><ul class="tag-list k-tag-chips"><li>Sample</li></ul></dd></div>`).join("")}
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
          const measureRating = ${measure};
          const fitRatingLayout = ${fitRatingLayout};
          const observeRatingLayout = ${observeRatingLayout};
          const measured = ${
            sweepWidths
              ? `(${sweep})(measureRating, ${JSON.stringify(title)}, fitRatingLayout)`
              : inspectorHeight
                ? `(${measureReflows})(fitRatingLayout)`
                : `(() => {
                   const unobserve = observeRatingLayout(document.querySelector(".insp-prop.is-rating"));
                   const result = measureRating();
                   unobserve();
                   return result;
                 })()`
          };
          document.getElementById("geometry").textContent = JSON.stringify(measured);
        });
      </script>`;
  const dom = await dumpDom(page, { files: { "rating.css": styles }, virtualTimeBudget: 3000 });
  return readProbe(dom, "geometry");
}

describe.runIf(browserAvailable())("Details rating rendered geometry", () => {
  it("keeps the rating layout stable when stacking removes vertical overflow", { timeout: 60000 }, async () => {
    const states = await render({
      lang: "en",
      width: 208,
      inspectorHeight: 189,
      labels: en.rating,
      title: enInspector.rating.title,
      tags: [enTags.namespaceOption.character],
    });
    expect(states).toEqual(Array(6).fill({ ...states[0], stacked: true, scrolls: false }));
  });
  it.each(cases)("shows the row label and each full option: $name", { timeout: 60000 }, async (scenario) => {
    const { options, title, besideTitle, belowTitle, rows, trackWidth } = await render(scenario);
    expect(title).toBe(scenario.title);
    expect(besideTitle || (scenario.allowStacked && belowTitle)).toBe(true);
    expect(options.map(({ text }) => text)).toEqual(Object.values(scenario.labels));
    expect(
      options.filter(({ fits }) => !fits),
      `rating track width: ${trackWidth}px`,
    ).toEqual([]);
    if (scenario.singleRow) expect(rows).toBe(1);
  });
  it.each([
    { lang: "en", labels: en.rating, title: enInspector.rating.title, namespaces: enTags.namespaceOption },
    { lang: "zh-CN", labels: zh.rating, title: zhInspector.rating.title, namespaces: zhTags.namespaceOption },
  ])(
    "keeps every starred option and row label visible across panel widths: $lang",
    { timeout: 60000 },
    async (scenario) => {
      const { artist, character, work } = scenario.namespaces;
      const { failureCount, firstFailures } = await render({
        ...scenario,
        width: 160,
        tags: [artist, character, work],
        sweepWidths: true,
      });
      expect(failureCount, JSON.stringify(firstFailures)).toBe(0);
    },
  );
});
