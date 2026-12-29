import { act, render } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ColorZone } from "../src/colors/ColorZone";
import { colorReplies, presetHex, stubRulerLayout } from "../src/colors/colors.fixtures";
import { NO_COLORS } from "../src/colors/colorSearch";
import { i18n } from "../src/i18n";
import { fakeBackend } from "../src/test/backend";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

// 选色区的版面：先在 jsdom 里挂真正的组件，把标记放进浏览器，用整套样式量。
// 颜料是画布，标记带不过去，这里只量位置、字号与对比度。

/** 图片页主区多宽：1440 的窗口开着侧栏与详情，1304 的窗口也开着，640 的窗口收起侧栏。640 那一档查找框收成钮。 */
const PLACES = [
  { width: 810, folded: false },
  { width: 674, folded: false },
  { width: 576, folded: true },
];
const pick = (...list) => ({
  ...NO_COLORS,
  cur: list.length - 1,
  list: list.map((name) => ({ hex: presetHex(name.replace("+", "")), any: name.startsWith("+") })),
});
const SEARCHES = {
  one: pick("greyPurple"),
  three: { ...pick("greyPurple", "+sakura", "+warmYellow"), cur: 0 },
  six: { ...pick("greyPurple", "sakura", "dustyPink", "+warmYellow", "+sky", "+blue"), cur: 0 },
  // 微调着碟子里的一种时多一颗“也要有”，最窄时可以换行，仍不许裁字或伸出去。
  sixAny: pick("greyPurple", "sakura", "dustyPink", "+warmYellow", "+sky", "+blue"),
};

async function markup({ width, folded }, search, open) {
  stubRulerLayout(width);
  fakeBackend(colorReplies);
  const view = render(
    h(ColorZone, {
      view: { search, open, setOpen: () => {}, picking: false, setPicking: () => {}, refresh: () => {} },
      colors: {
        change: () => {},
        clear: () => {},
        onFull: () => {},
        source: {
          here: {
            scope: { kind: "all" },
            conditions: { conditions: [] },
            cursor: null,
            limit: 1,
            knownPlaceholders: [],
          },
          safe: false,
          version: 4,
          ready: true,
          adopt: () => {},
          onError: () => {},
        },
        missing: open ? 12 : 0,
        fill: null,
      },
      folded,
      count: "1,284 张",
    }),
  );
  await act(() => new Promise((done) => setTimeout(done, 20)));
  const html = view.container.innerHTML;
  view.unmount();
  vi.restoreAllMocks();
  return html;
}

function measure() {
  return [...document.querySelectorAll(".sample")].map((sample) => {
    const box = (selector) => sample.querySelector(selector)?.getBoundingClientRect();
    const host = sample.getBoundingClientRect();
    const text = [...sample.querySelectorAll("*")].filter(
      (node) => node.checkVisibility() && [...node.childNodes].some((one) => one.nodeType === 3 && one.data.trim()),
    );
    const [presets, tolerance, wall, zone] = [".presets", ".tol-seg", ".below", ".color-zone"].map(box);
    return {
      sample: sample.dataset.name,
      beyond: [...sample.querySelectorAll(".color-zone *")]
        .filter((node) => node.checkVisibility() && !node.closest(".dab, .frames, canvas"))
        .filter((node) => node.getBoundingClientRect().right > host.right + 0.5)
        .map((node) => node.className),
      cut: text
        .filter((node) => node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0)
        .map((n) => n.className),
      fonts: [...new Set(text.map((node) => getComputedStyle(node).fontSize))].filter(
        (size) => !["12px", "13px", "16px"].includes(size),
      ),
      cond: box(".cond")?.height,
      strip: box(".color-strip")?.height,
      bits: [...sample.querySelectorAll(".bit")].filter((bit) => bit.checkVisibility()).length,
      muted: box(".hue .muted")?.height,
      beside:
        presets &&
        tolerance.left >= presets.right - 0.5 &&
        tolerance.top < presets.bottom &&
        tolerance.bottom > presets.top,
      pushed: wall.top >= zone.bottom - 0.5,
    };
  });
}

/** 详情色卡下面那一行：字与墨线落在详情面板的纸上，对比够不够。颜料是什么颜色都一样，纯白、纯黑也看得清。 */
function measureContrast() {
  const board = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const paint = (...layers) => {
    board.clearRect(0, 0, 1, 1);
    for (const css of layers) {
      board.fillStyle = css;
      board.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = [...board.getImageData(0, 0, 1, 1).data].map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return [...document.querySelectorAll(".inspector")].map((panel) => {
    const paper = getComputedStyle(panel).backgroundColor;
    const ratio = (css) => {
      const [high, low] = [paint(paper, css), paint(paper)].sort((a, b) => b - a);
      return (high + 0.05) / (low + 0.05);
    };
    const [rest, on] = panel.querySelectorAll(".find-row > button");
    return {
      theme: panel.dataset.name,
      rest: ratio(getComputedStyle(rest).color),
      on: ratio(getComputedStyle(on, "::before").backgroundColor),
      line: Number.parseFloat(getComputedStyle(on, "::before").height),
    };
  });
}

const page = (body, probe, theme = "light") => `<!doctype html><html data-theme="${theme}"><meta charset="utf-8">
  <link rel="stylesheet" href="app.css"><style>*{transition:none!important} body{overflow:auto!important}</style>
  <pre id="out"></pre>${body}
  <script>document.fonts.ready.then(() => { document.getElementById("out").textContent = JSON.stringify((${probe})()); });</script>`;
const run = async (body, probe, theme) =>
  readProbe(
    await dumpDom(page(body, probe, theme), {
      files: { "app.css": appStyles(undefined, { inlineFonts: true }) },
      windowSize: [1000, 900],
      virtualTimeBudget: 3000,
    }),
  );

describe.runIf(browserAvailable())("colour search rendered geometry", () => {
  const samples = [];
  beforeAll(async () => {
    for (const place of PLACES)
      for (const [name, search] of Object.entries(SEARCHES))
        for (const open of place.folded ? [true, false] : [true])
          samples.push({
            name: `${place.width} ${name} ${open ? "open" : "strip"}`,
            place,
            html: await markup(place, search, open),
          });
  }, 60000);
  afterEach(() => vi.restoreAllMocks());

  it("fits every width without cutting text, and pushes the wall down", { timeout: 60000 }, async () => {
    expect(i18n.language).toBe("zh-CN");
    const body = samples.map(
      ({ name, place, html }) =>
        `<div class="sample" data-name="${name}" style="container:main/inline-size;width:${place.width}px">${html}<div class="below">图片墙</div></div>`,
    );
    const measured = await run(body.join(""), measure);
    expect(measured).toHaveLength(samples.length);
    for (const { sample, beyond, cut, fonts, pushed } of measured)
      expect({ sample, beyond, cut, fonts, pushed }).toEqual({ sample, beyond: [], cut: [], fonts: [], pushed: true });
    const of = (name) => measured.find(({ sample }) => sample === name);
    // 选一种或三种时，条件、三档和工具都在一行。
    for (const width of [810, 674, 576])
      for (const name of ["one", "three"])
        expect(of(`${width} ${name} open`).cond, `${width} ${name}`).toBeLessThan(40);
    expect(of("810 one open").muted).toBeGreaterThanOrEqual(40);
    // 极窄窗：选满六种条件仍是一行，三档在试色右侧；收起后一行 40 px，六种都露着。
    expect(of("576 six open").cond).toBeLessThan(40);
    for (const name of ["one", "three", "six"]) expect(of(`576 ${name} open`).beside, name).toBe(true);
    expect(of("576 six strip")).toMatchObject({ strip: 40, bits: 6 });
  });

  it("keeps the find row readable on the panel, day and night", { timeout: 60000 }, async () => {
    const row = `<aside class="inspector" data-name="x" style="--inspector-width:320px"><div class="insp-body"><div class="find-row">
      <button type="button" style="left:0;width:90px"><span>16 张</span></button>
      <button type="button" aria-pressed="true" style="left:90px;width:90px"><span>8</span></button></div></div></aside>`;
    for (const theme of ["light", "dark"]) {
      const [seen] = await run(row, measureContrast, theme);
      expect(seen.rest, theme).toBeGreaterThanOrEqual(4.5);
      expect(seen.on, theme).toBeGreaterThanOrEqual(3);
      expect(seen.line).toBeGreaterThanOrEqual(2);
    }
  });
});
