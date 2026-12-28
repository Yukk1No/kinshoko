import { fireEvent, render, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { createElement as h } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { i18n } from "../src/i18n";
import { SelectionPanel } from "../src/library/SelectionPanel";
import { ArtistJump, ArtistOrigin } from "../src/subscriptions/artistJump";
import { status } from "../src/subscriptions/subscriptions.fixtures";
import { fakeBackend } from "../src/test/backend";
import { pixelsOf, stubOffscreenImages } from "../src/test/offscreenImage";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

// 详情面板选中一张时的版面：先在 jsdom 里挂真正的组件，把标记放进浏览器，用整套样式量。

/** 面板宽（拖得到的最窄是 280，窄窗口里浮起时更窄），内容宽再少 8 px 桌面与两边 16 px。 */
const WIDTHS = [208, 240, 280, 320];
/** 平常的图、边长上万的图、来源行写着去不成的原因。 */
const STATES = [
  ["ready", [2480, 3508]],
  ["long", [12480, 13508]],
  ["problem", [2480, 3508]],
];
const origins = (score) => [{ kind: "source", source: "model:pixai", score }];
const tag = (name, score) => ({
  tag: { id: name, namespace: "general", name, untranslated: false, hasExternal: true },
  origins: origins(score),
});

function backend(width, height) {
  fakeBackend.typed({
    catalog_image_tags: {
      image: {
        imageId: "img",
        tags: [
          tag("蓝发", 0.95),
          tag("逆光", 0.9),
          tag("室内", 0.6),
          tag("窗户", 0.5),
          tag("单人", 0.3),
          tag("椅子", 0.2),
        ],
        rejected: [{ id: "x", namespace: "general", name: "眼镜", untranslated: false, hasExternal: true }],
      },
      identities: [],
    },
    image: {
      id: "img",
      originalName: "一个很长很长的文件名，长到一行绝对放不下_p0_master1200.png",
      width,
      height,
      folders: [],
      note: { manual: "我写的备注", sources: [{ source: "eagle:lib", text: "来源里的备注" }] },
      deletedAt: null,
      collectedAt: Date.UTC(2026, 11, 20, 4),
      sourceLinks: ["https://www.pixiv.net/artworks/42"],
      versions: { previous: null, newer: [] },
      taggingFailure: null,
      rating: { imageId: "img", suggested: "questionable", manual: null, effective: "questionable" },
      pixivWorkId: "42",
    },
  });
}

/** 看色卡的几种样子：没在看、悬停、刚复制，看明度时的同样三种，和刚复制整组。 */
const LOOKS = ["idle", "hover", "copied", "values", "valuesHover", "valuesCopied", "copiedAll"];

/** 一种语言、一种情形，色卡的每种样子各取一份标记；`hover` 正悬停在占比最大的颜色上。 */
async function markup(lang, state, [width, height]) {
  const login = state !== "problem";
  await i18n.changeLanguage(lang);
  const images = stubOffscreenImages(
    pixelsOf([[136, 136, 136], 50], [[138, 7, 90], 20], [[196, 71, 58], 15], [[11, 154, 91], 10], [[16, 200, 220], 5]),
  );
  backend(width, height);
  const view = render(
    h(
      ArtistJump,
      {
        section: "browse",
        generation: 0,
        navigate: () => {},
        onOpenSettings: () => {},
        safe: false,
        status: status(login ? {} : { login: { state: "loggedOut" } }),
      },
      h(
        ArtistOrigin,
        { value: { cardId: "c", viewKey: "v", current: () => true } },
        h(SelectionPanel, {
          libraryId: `${lang}-${state}`,
          selected: new Set(["img"]),
          onClear: () => {},
          reloadKey: 0,
          onError: () => {},
        }),
      ),
    ),
  );
  const find = (selector) =>
    waitFor(() => {
      const found = view.container.querySelector(selector);
      if (!found) throw new Error(`${selector} is not on the page`);
      return found;
    });
  await find(".insp-size");
  await find('[data-tier="low"]');
  await images.load(0);
  if (!login) {
    fireEvent.click(await find(".insp-source [data-jump-from]"));
    await find(".insp-source-problem");
  }
  await find(".insp-stroke > button");
  const html = {};
  const keep = (look) => {
    html[look] = view.container.innerHTML;
  };
  /** 悬停一种颜色，点一下，再移开，记下前两步的样子。 */
  const tryColor = async (index, hover, copied) => {
    const button = view.container.querySelectorAll(".insp-stroke > button")[index];
    fireEvent.pointerEnter(button);
    await find(".insp-reading > .insp-amount + b");
    keep(hover);
    fireEvent.click(button);
    await find(".insp-copied");
    keep(copied);
    fireEvent.pointerLeave(button);
  };
  keep("idle");
  await tryColor(0, "hover", "copied");
  fireEvent.click(await find(".insp-values"));
  await waitFor(() => expect(view.container.querySelector(".insp-reading").textContent).toBe(""));
  keep("values");
  await tryColor(1, "valuesHover", "valuesCopied");
  fireEvent.click(await find(".insp-values + .k-icon-btn"));
  await waitFor(() => {
    expect(view.container.querySelector(".insp-copied")).toBeTruthy();
    // 复制整组时没有色值。
    expect(view.container.querySelector(".insp-reading > b")).toBeNull();
  });
  keep("copiedAll");
  view.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  return html;
}

function measure() {
  const lines = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    // 同一行里换了字体的字，顶边会差一两个像素。
    const tops = [...range.getClientRects()].map((rect) => rect.top).sort((a, b) => a - b);
    return tops.filter((top, i) => i === 0 || top - tops[i - 1] > 6).length;
  };
  return [...document.querySelectorAll(".inspector")].map((panel) => {
    const body = panel.querySelector(".insp-body");
    const edge = body.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(body).paddingRight);
    const beyond = [...body.querySelectorAll(".selection *")]
      .filter((node) => !node.closest(".sr-only, .k-tag-field") && node.checkVisibility())
      // 添加标签的框两边各伸出 8 px，让里面的字与标签对齐；图标按钮的底比图标宽，允许伸出 6 px，图标本身和文字对齐。
      .filter((node) => node.getBoundingClientRect().right > edge + (node.matches(".k-icon-btn") ? 6 : 0.5))
      .map((node) => `${node.tagName}.${node.getAttribute("class")}`);
    const row = (selector) => panel.querySelector(selector).getBoundingClientRect().height;
    return {
      panel: `${panel.lang} ${panel.dataset.state} ${panel.dataset.width}`,
      beyond,
      scrollsSideways: body.scrollWidth > body.clientWidth,
      dateLines: lines(panel.querySelector(".insp-rating time")),
      sizeLines: [...panel.querySelectorAll(".insp-size > span:not(.insp-frame, .sr-only), .insp-reading > *")]
        .filter((node) => node.checkVisibility())
        .every((node) => lines(node) === 1),
      hexShown: panel.querySelector(".insp-reading > b").checkVisibility(),
      ratingRow: row(".insp-rating"),
      sourceRow: row(".insp-source"),
    };
  });
}

/** 尺寸行与它下面：标签有没有挪动、一行里的几样有没有叠住或伸出去、读数在不在。 */
function measureLooks() {
  return [...document.querySelectorAll(".inspector")].map((panel) => {
    const size = panel.querySelector(".insp-size");
    const row = size.getBoundingClientRect();
    const boxes = [...size.querySelectorAll(":scope > :not(.insp-reading, .sr-only), .insp-reading > *")]
      .filter((node) => node.checkVisibility())
      .map((node) => node.getBoundingClientRect())
      .sort((a, b) => a.left - b.left);
    const seen = (selector) => Boolean(panel.querySelector(selector)?.checkVisibility());
    return {
      panel: `${panel.lang} ${panel.dataset.state} ${panel.dataset.width}`,
      tagsAt: Math.round(panel.querySelector(".tag-panel").getBoundingClientRect().top - row.top),
      rowHeight: row.height,
      apart: boxes.every((box, i) => i === 0 || box.left >= boxes[i - 1].right - 0.6),
      // 行尾的图标按钮底比图标宽，伸出 5 px，图标本身和文字对齐。
      inside: boxes.at(-1).right <= row.right + 5.5,
      hex: seen(".insp-reading > b"),
      copied: seen(".insp-copied svg"),
      ruler: getComputedStyle(panel.querySelector(".insp-ruler")).opacity,
    };
  });
}

function measureFold() {
  const box = document.querySelector(".insp-fold");
  const shown = () =>
    [...box.querySelectorAll("[data-tier], .is-rejected")]
      .filter((chip) => chip.checkVisibility())
      .map((chip) => chip.querySelector(".tag-name").textContent)
      .join();
  const at = (fold, open) => {
    box.dataset.fold = fold;
    box.toggleAttribute("data-open", open);
    return shown();
  };
  const acts = document.querySelector(".k-note-acts");
  const idle = acts.checkVisibility();
  document.querySelector(".selection-note-field textarea").focus();
  return {
    all: at(0, false),
    low: at(1, false),
    mid: at(2, false),
    open: at(2, true),
    noteActionsIdle: idle,
    noteActionsEditing: acts.checkVisibility(),
  };
}

const page = (panels, measureFn) => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css">
  <pre id="geometry"></pre>${panels}
  <script>
    document.fonts.ready.then(() => {
      document.getElementById("geometry").textContent = JSON.stringify((${measureFn})());
    });
  </script>`;
const inspector = (html, width, lang, state) => `
  <aside class="inspector" data-collapsed="false" lang="${lang}" data-state="${state}" data-width="${width}"
    style="--inspector-width:${width}px;height:900px"><div class="insp-body">${html}</div></aside>`;

describe.runIf(browserAvailable())("single image details rendered geometry", () => {
  const sheets = [];
  const run = async (panels, measureFn) =>
    readProbe(
      await dumpDom(page(panels, measureFn), {
        files: { "app.css": appStyles(undefined, { inlineFonts: true }) },
        virtualTimeBudget: 3000,
      }),
      "geometry",
    );

  beforeAll(async () => {
    mockConvertFileSrc("windows");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    for (const lang of ["zh-CN", "en"])
      for (const [state, size] of STATES) sheets.push({ lang, state, html: await markup(lang, state, size) });
    await i18n.changeLanguage("zh-CN");
  }, 60000);
  afterEach(() => vi.restoreAllMocks());

  it("keeps the date, the reading and the browser icon inside the panel at every width", {
    timeout: 60000,
  }, async () => {
    const panels = sheets.flatMap(({ html, lang, state }) =>
      WIDTHS.map((width) => inspector(html.hover, width, lang, state)),
    );
    const measured = await run(panels.join(""), measure);
    expect(measured).toHaveLength(WIDTHS.length * STATES.length * 2);
    const broken = measured.filter(
      (one) => one.beyond.length > 0 || one.scrollsSideways || one.dateLines !== 1 || !one.sizeLines || !one.hexShown,
    );
    expect(broken).toEqual([]);
    // 拖得到的最窄宽度起，分级与日期、来源各占一行。
    const oneLine = measured.filter(({ panel }) => /^zh-CN ready (280|320)$/.test(panel));
    expect(oneLine).toHaveLength(2);
    for (const { panel, ratingRow, sourceRow } of oneLine)
      expect({ panel, ratingRow: ratingRow <= 26, sourceRow: sourceRow <= 26 }).toEqual({
        panel,
        ratingRow: true,
        sourceRow: true,
      });
  });

  it("keeps the size row on one line and the tags in place while colours are read, copied or shown as values", {
    timeout: 60000,
  }, async () => {
    const shown = sheets.filter(({ state }) => state !== "problem");
    const panels = LOOKS.flatMap((look) =>
      shown.flatMap(({ html, lang, state }) =>
        [200, ...WIDTHS].map((width) => inspector(html[look], width, lang, `${state}-${look}`)),
      ),
    );
    const measured = await run(panels.join(""), measureLooks);
    expect(measured).toHaveLength(LOOKS.length * shown.length * (WIDTHS.length + 1));
    const [{ tagsAt }] = measured;
    const wrong = measured.filter(({ panel, ...one }) => {
      const look = panel.split(" ")[1].split("-")[1];
      const steady = one.tagsAt === tagsAt && one.rowHeight === 24 && one.apart && one.inside;
      const hex = !["idle", "values", "copiedAll"].includes(look);
      const ruler = /^values|All$/.test(look) ? "1" : "0";
      return !steady || one.hex !== hex || one.copied !== /opied/.test(look) || one.ruler !== ruler;
    });
    expect(wrong).toEqual([]);
  });

  it("hides whole confidence tiers per fold level, and note actions until editing", { timeout: 60000 }, async () => {
    expect(await run(inspector(sheets[0].html.hover, 320, "zh-CN", "ready"), measureFold)).toEqual({
      all: "蓝发,逆光,室内,窗户,单人,椅子,眼镜",
      low: "蓝发,逆光,室内,窗户",
      mid: "蓝发,逆光",
      open: "蓝发,逆光,室内,窗户,单人,椅子,眼镜",
      noteActionsIdle: false,
      noteActionsEditing: true,
    });
  });
});
