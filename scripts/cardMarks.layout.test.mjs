// 图片四角的标记（src/ui/CardMarks.tsx）在窄卡片与扁卡片上互不重叠：静止、指到、选了几张三种状态，
// 图片墙、订阅墙、回收站几种最挤的内容，在 Chromium 里量真实排版（浏览器、启动与读回见 layoutHarness.mjs）。
import { describe, expect, it } from "vitest";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

// 封面的宽与高（CSS px）：最密一档排三列时叠纸封面窄到 96 px，长条图可以矮到放不下上下两枚。
const WIDTHS = [96, 100, 104, 109, 110, 116, 124, 125, 126, 143, 144, 151, 152, 168, 220];
const HEIGHTS = [40, 62, 63, 64, 90, 200];

// 出现与隐去由悬停决定，无头浏览器里指不到每一张：照 card-marks.css 的变量直接写在卡片与标记层上。
const STATES = {
  rest: "--k-acts: 0; --k-acts-rest: initial; --k-tight: initial; --k-tight-icon: initial",
  hover: "--k-check: 1; --k-acts: 1; --k-acts-rest: 0; --k-tight: none; --k-tight-icon: block",
  multi: "--k-check: 1; --k-acts: 0; --k-acts-rest: initial; --k-tight: initial; --k-tight-icon: initial",
};

const icon = (size) => `<svg width="${size}" height="${size}"></svg>`;
const slot = (corner, html) => (html ? `<div class="k-media-corner is-${corner}">${html}</div>` : "");
const text = (value) => `<span class="k-mark-text">${value}</span>`;
const count = (n) => `<button type="button" class="k-mark card-count">${icon(12)}${text(n)}</button>`;
const check = `<button type="button" class="k-mark is-check card-check" role="checkbox" aria-checked="false">${icon(12)}</button>`;
const sources = `<button type="button" class="k-mark card-sources">${icon(12)}${text("12 处")}</button>`;
const pages = (value, chars) =>
  `<span class="k-mark pw-collected is-pages"${chars ? ` data-chars="${chars}"` : ""}>${icon(12)}${text(value)}</span>`;
const act = (cls) => `<button type="button" class="k-mark-act ${cls}">${icon(14)}</button>`;
const heart = act("pw-heart is-on");
const bar = (html) => `<div class="k-mark-bar">${html}</div>`;

// 每种内容写成界面里的两层：卡片（里面有自己的左下标记）与后面的标记层。
const collectAndHeart = slot("bottomEnd", bar(act("pw-arrow") + heart));
const libraryName = `<span class="k-name k-mark-text">一个名字特别特别长的角色与场景参考图库</span>`;
const CASES = [
  { name: "图片墙的一摞", stack: true, marks: slot("topStart", count(128)) + slot("bottomStart", sources) },
  { name: "图片墙的单张", marks: slot("bottomStart", sources) },
  {
    name: "订阅墙，三位页数",
    stack: true,
    inner: slot("bottomStart", pages("120/200", "long")),
    marks: slot("topStart", count(200)) + collectAndHeart,
  },
  {
    name: "订阅墙，两位页数",
    stack: true,
    inner: slot("bottomStart", pages("12/48", "mid")),
    marks: slot("topStart", count(48)) + collectAndHeart,
  },
  {
    name: "订阅墙，一位页数",
    stack: true,
    inner: slot("bottomStart", pages("1/3")),
    marks: slot("topStart", count(3)) + collectAndHeart,
  },
  {
    name: "订阅墙，正在收",
    inner: slot("bottomStart", `<span class="k-mark pw-collected is-busy">${icon(12)}${text("正在收")}</span>`),
    marks: slot("bottomEnd", bar(heart)),
  },
  {
    name: "订阅墙，正在收（英文）",
    stack: true,
    inner: slot("bottomStart", `<span class="k-mark pw-collected is-busy">${icon(12)}${text("Adding")}</span>`),
    marks: slot("topStart", count(48)) + slot("bottomEnd", bar(heart)),
  },
  { name: "回收站", origin: slot("bottomStart", `<span class="k-mark trash-origin">${icon(12)}${libraryName}</span>`) },
];

function cell({ name, stack = false, inner, origin, marks = "" }, state, width, height) {
  const box = `width: ${width}px; height: ${height}px`;
  const at = `left: 0; top: 0; ${box}; ${STATES[state]}`;
  // 订阅墙的卡片用 MediaCardFrame；图片墙与回收站的卡片是 .card。
  const card = origin
    ? `<div class="card" style="${at}"><div class="trash-origin-slot">${origin}</div></div>`
    : `<div class="k-media-card pw-card${stack ? " is-stack" : ""}" style="${at}"><div class="k-media-card-content">${inner ?? ""}</div></div>`;
  const multi = state === "multi" ? ' data-multi=""' : "";
  return `<div class="cell" data-name="${name} ${state} ${width}×${height}" data-state="${state}"${multi} style="${box}">
    ${card}<div class="k-marks" style="${at}">${slot("topEnd", check)}${marks}</div></div>`;
}

async function measure() {
  const states = Object.keys(STATES);
  const sizes = WIDTHS.flatMap((width) => HEIGHTS.map((height) => [width, height]));
  const cells = CASES.flatMap((one) => states.flatMap((state) => sizes.map((size) => cell(one, state, ...size))));
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>${appStyles()}</style>
<style>.cell { position: relative; margin: 8px; } html, body { height: auto; overflow: visible; }</style>
</head><body>${cells.join("")}<pre id="out"></pre>
<script>
  const problems = [];
  let measured = 0;
  for (const cell of document.querySelectorAll(".cell")) {
    const acts = cell.dataset.state === "hover";
    // 看得见的标记：动作条只在指到时算整条，平时只算已收藏的心形；勾平时不出现。
    const seen = [...cell.querySelectorAll(acts ? ".k-mark, .k-mark-bar" : ".k-mark, .k-mark-act.is-on")]
      .filter((mark) => cell.dataset.state !== "rest" || !mark.matches(".is-check"))
      .map((mark) => ({ name: mark.className, r: mark.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0);
    measured += seen.length;
    const box = cell.getBoundingClientRect();
    for (const [i, a] of seen.entries()) {
      if (a.r.left < box.left || a.r.right > box.right || a.r.top < box.top || a.r.bottom > box.bottom)
        problems.push(cell.dataset.name + "：" + a.name + " 超出封面");
      for (const b of seen.slice(i + 1)) {
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 0.5 && h > 0.5)
          problems.push(cell.dataset.name + "：" + a.name + " 压住 " + b.name + " " + w.toFixed(1) + "×" + h.toFixed(1));
      }
    }
  }
  document.getElementById("out").textContent = JSON.stringify({ measured, problems: problems.slice(0, 40) });
</script></body></html>`;
  return readProbe(await dumpDom(html, { windowSize: [640, 1200] }));
}

describe.runIf(browserAvailable())("card corner marks in Chromium", () => {
  it("never overlap or leave the cover at any width, height or state", { timeout: 60_000 }, async () => {
    const { measured, problems } = await measure();
    expect(measured).toBeGreaterThan(1000);
    expect(problems).toEqual([]);
  });
});
