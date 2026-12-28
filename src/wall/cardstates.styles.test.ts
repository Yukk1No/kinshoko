import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import { appCss as css } from "../test/appCss";
import { flatCss, flatRules } from "../test/flatCss";

// 卡片从书里飞回、还没落地时自己藏着，它后面的标记层也不能先露出来（#154）。
// 遮着的、交给封印影子的卡片根本不渲染标记层，见 Wall.marks.test.tsx。
const lines = flatRules(css);

it("指到叠纸或紧邻的角标时，整摞同步拿起，滚动或减弱动效时保持原位", () => {
  const stack = ".card.is-stack:is(:hover, :where(:has(+ .k-marks:hover)))";
  const layers = [".stack-cover", ".trash-origin-slot", ".stack-contact"];
  expect(cssRule(css, `${stack} > .stack-cover`).transform).toBe("translateY(-3px)");
  expect(cssRule(css, `${stack} > .trash-origin-slot`).transform).toBe("translateY(-3px)");
  expect(cssRule(css, `${stack} > .stack-contact`).transform).toBe("translateY(5px) scaleX(1.06)");
  expect(cssRule(css, `${stack} > .stack-sheet`).transform).toBe("var(--hot)");
  const still = (root: string) => layers.map((layer) => `${root} > ${layer}`).join(", ");
  const scrolling = `.wall[data-scrolling] ${stack}`;
  expect(cssRule(css, `${scrolling} > .stack-sheet`).transform).toBe("var(--rest)");
  expect(cssRule(flatCss(css), still(scrolling)).transform).toBe("none");
  expect(flatCss(css)).toContain(
    `@media (prefers-reduced-motion: reduce) { ${stack} > .stack-sheet { transform: var(--rest); } ${still(stack)} { transform: none; }`,
  );
});

// 藏着的卡片看不见遮蔽的过渡：模糊滤镜的过渡不能交给合成器，留着它会让主线程在封印／释放的每一帧都重绘（#176）。
describe("藏着的卡片不跑遮蔽过渡", () => {
  const rule = (selector: string) => {
    const i = css.indexOf(selector);
    return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
  };
  it("交给封印影子的卡片与飞回中的卡片：图片的模糊和墨色都不过渡", () => {
    for (const selector of [
      '.card[data-leaving="true"] img',
      '.card[data-leaving="true"]::after',
      ".card.is-arriving img",
      ".card.is-arriving::after",
    ]) {
      expect(rule(selector), selector).toMatch(/transition:\s*none/);
    }
  });
  it("这条规则写在遮蔽过渡之后，同等优先级时由它生效", () => {
    expect(css.indexOf(".card.is-arriving img")).toBeGreaterThan(css.indexOf('.card img[data-loaded="instant"]'));
  });
});

// 卡片在读屏里的名称来自图的 alt；用 visibility 或 display 藏图，读不出来的那张就没有名字了。
describe("读不出来的缩略图", () => {
  it("只有整摞被遮的页可以藏图，其余规则都不把卡片上的图移出读屏", () => {
    const hiding = lines.flatMap((line) => {
      const [selectors, body] = line.split("{");
      if (!/(?:visibility:\s*hidden|display:\s*none)/.test(body)) return [];
      return selectors.split(",").filter((selector) => /\.card(?![\w-]).*\bimg\b[^+~]*$/.test(selector));
    });
    expect(hiding.map((selector) => selector.trim())).toEqual([
      '.card.is-stack > .stack-sheet[data-veiled="true"] img',
    ]);
  });
  it("说明盖住占位图与浏览器的破图", () => {
    for (const selector of [".card-error", ".pw-card-error"]) {
      const body = lines.find((line) => line.startsWith(`${selector} {`)) ?? "";
      expect(body, selector).toMatch(/position:\s*absolute/);
      expect(body, selector).toMatch(/background:\s*var\(--card\)/);
    }
  });
});

it("回收站的图库名在缩略图上、封印遮罩下", () => {
  expect(cssRule(css, ".trash-origin-slot")["z-index"]).toBe("1");
});

it("封印遮罩半透明，图库名在封印时直接隐藏", () => {
  expect(cssRule(css, '.card[data-veiled="true"] .trash-origin').visibility).toBe("hidden");
});
