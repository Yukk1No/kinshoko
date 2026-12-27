import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import { appCss as css } from "../test/appCss";
import { flatRules } from "../test/flatCss";

// 卡片从书里飞回、还没落地时自己藏着，它后面的标记层也不能先露出来（#154）。
// 遮着的、交给封印影子的卡片根本不渲染标记层，见 Wall.marks.test.tsx。
const lines = flatRules(css);

describe("藏着的卡片连同四角的标记一起藏", () => {
  it("飞回中的卡片：标记等落地后再出现", () => {
    expect(lines).toContain(".is-arriving + .k-marks { visibility: hidden; }");
  });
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
