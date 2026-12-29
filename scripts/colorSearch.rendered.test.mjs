import { act, fireEvent, render } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ColorZone } from "../src/colors/ColorZone";
import { colorReplies, presetHex, stubRulerLayout } from "../src/colors/colors.fixtures";
import { NO_COLORS } from "../src/colors/colorSearch";
import { INK } from "../src/colors/mark";
import { i18n } from "../src/i18n";
import { PictureLook } from "../src/library/ImageLook";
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

/** 详情面板三种宽度下内容有多宽：默认、最窄、窄窗口里浮起时最窄。 */
const PANELS = [320, 280, 200];
/** 纯白打头、鲜红收尾，最窄的一段只有几个字宽。 */
const HARD = ["#ffffff", "#9a8cab", "#000000", "#cac7d4", "#fe3c4e"].map((hex, i) => ({
  hex,
  share: [0.55, 0.24, 0.09, 0.08, 0.04][i],
}));

/**
 * 详情色卡的每种样子各取一份标记：平时、指着最后一段颜料、指着它底下的字、第一段已在找、看明度时又指着。
 * 张数放得很大，字最长。
 */
async function cards(width, lang) {
  await i18n.changeLanguage(lang);
  fakeBackend({
    color_counts: ({ filters }) => ({
      counts: filters.map(() => 12840),
      palettes: { ready: 1, pending: 0, version: 4 },
    }),
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width - 32);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const source = { here: {}, safe: false, version: 4, ready: true, adopt: () => {}, onError: () => {} };
  const look = (list, painted = false) =>
    h(PictureLook, {
      imageId: "a",
      width: 2480,
      height: 3508,
      palette: list,
      find: {
        search: painted ? { ...NO_COLORS, cur: 0, list: [{ hex: HARD[0].hex, any: false }] } : NO_COLORS,
        toggle: () => {},
        source,
        narrowed: painted,
        findEverywhere: () => {},
      },
    });
  const html = {};
  const view = render(look(null));
  const keep = async (name) => {
    await act(() => new Promise((done) => setTimeout(done, 10)));
    html[name] = view.container.innerHTML;
  };
  const last = (selector) => [...view.container.querySelectorAll(selector)].at(-1);
  await keep("loading");
  view.rerender(look(HARD));
  await keep("rest");
  fireEvent.pointerEnter(last(".insp-stroke > button"));
  await keep("paint");
  fireEvent.pointerLeave(last(".insp-stroke > button"));
  view.rerender(look(HARD, true));
  await keep("picked");
  fireEvent.pointerEnter(last(".find-row > button"));
  await keep("hot");
  fireEvent.click(view.container.querySelector(".insp-values"));
  await keep("values");
  view.unmount();
  vi.restoreAllMocks();
  await i18n.changeLanguage("zh-CN");
  return html;
}

/** 色卡底下写着什么、伸没伸出去、压没压到标签和明度尺，字与墨落在详情面板的纸上够不够清楚。 */
function measureCards() {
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
    const look = panel.querySelector(".insp-look").getBoundingClientRect();
    const tags = panel.querySelector(".below").getBoundingClientRect();
    // 选着的那一道墨，`clip-path` 收住的不算。
    const inks = [...panel.querySelectorAll(".find-ink")].filter(
      (node) =>
        node.checkVisibility({ visibilityProperty: true }) &&
        getComputedStyle(node).clipPath !== "inset(0px 100% 0px 0px)",
    );
    const inkBoxes = inks.map((node) => node.getBoundingClientRect());
    const labels = [...panel.querySelectorAll(".find-label")].filter((node) =>
      node.checkVisibility({ visibilityProperty: true }),
    );
    const parts = labels
      .flatMap((label) => [...label.children])
      .filter((node) => node.checkVisibility())
      .map((node) => node.getBoundingClientRect());
    return {
      name: panel.dataset.name,
      words: labels.map((node) => node.innerText.replace(/\s+/g, " ").trim()),
      inks: inks.length,
      inside: parts.every((box) => box.left >= look.left - 0.5 && box.right <= look.right + 0.5),
      clear: [...parts, ...inkBoxes].every((box) => box.bottom <= tags.top),
      // 墨在字的上面，两样不叠。
      apart: inkBoxes.every((ink) => parts.every((box) => box.top >= ink.top + ink.height / 2 + 2)),
      tagsAt: Math.round(tags.top - look.top),
      ruler: getComputedStyle(panel.querySelector(".insp-ruler") ?? panel).opacity,
      text: labels.map((node) => ratio(getComputedStyle(node).color)),
      ink: ratio(panel.dataset.ink),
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

  it("writes nothing under the colour card until it is pointed at", { timeout: 60000 }, async () => {
    const kept = [];
    for (const lang of ["zh-CN", "en"])
      for (const width of PANELS)
        for (const [state, html] of Object.entries(await cards(width, lang)))
          for (const tight of [false, true])
            kept.push({ name: `${lang} ${width} ${tight} ${state}`, width, html, tight });
    const looks = (ink) =>
      kept
        .map(
          ({ name, width, html, tight }) => `<aside class="inspector" data-name="${name}" data-ink="rgb(${ink})"
            style="position:relative;width:${width}px;--inspector-width:${width}px"><div class="insp-body" style="padding:16px">
            <div class="selection is-specimen"${tight ? ' style="gap:16px"' : ""}><div class="insp-look">${html}</div>
            <div class="below">标签</div></div></div></aside>`,
        )
        .join("");
    const [day, night] = await Promise.all([
      run(looks(INK.day), measureCards, "light"),
      run(looks(INK.night), measureCards, "dark"),
    ]);
    for (const seen of [...day, ...night]) {
      const { name, words, inks } = seen;
      const state = name.split(" ").at(-1);
      expect(seen, name).toMatchObject({ inside: true, clear: true, apart: true });
      // 每种样子下标签都在同一处。
      const rest = day.find((one) => one.name === name.replace(/\w+$/, "rest"));
      expect(seen.tagsAt, name).toBe(rest.tagsAt);
      const said = { paint: 1, hot: 1 }[state] ?? 0;
      expect({ words: words.length, inks }, name).toEqual({ words: said, inks: { picked: 1, hot: 2 }[state] ?? 0 });
      expect(seen.ruler, name).toBe(state === "values" ? "1" : state === "loading" ? seen.ruler : "0");
      for (const ratio of seen.text) expect(ratio, name).toBeGreaterThanOrEqual(4.5);
      expect(seen.ink, name).toBeGreaterThanOrEqual(3);
    }
    const said = (name) => day.find((one) => one.name === name).words[0];
    expect(said("zh-CN 320 false paint")).toBe("找同色 999+ 张");
    expect(said("zh-CN 280 false hot")).toBe("找同色 12,840 张 点了剩 12,840 张");
    expect(said("zh-CN 200 false hot")).toBe("点了剩 12,840 张");
  });
});
