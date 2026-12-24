import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
import ui from "./uiCss";

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

/** 可以用省略号的选择器：用户自己起的名字、写下的单行 bio、用户给的路径与网址、输入框与单行下拉框里的文字（#481）。
 * 程序自己的文字放不下就换行、改短或让容器变宽。bio 的完整文字在悬停提示里。 */
const ALLOWED = new Set([
  ".k-name",
  ".pw-artist-hero-bio",
  ".pw-result-word",
  ".viewer-title",
  ".create-library-path-text",
  ".insp-links a",
  // 详情面板收起来的文件信息：行首是固定文字，后面跟文件名，展开后写全。
  ".insp-file-brief",
  "input.k-input",
  ".k-input input",
  ".k-select-value",
  ".topbar > .search .search-field input",
  // 智能文件夹的条件条：条件块是标签名与画师写的字，整块藏起，不切开字；全部条件在悬停提示里（Item #176）。
  ".search-lead > .smart-folder-query",
]);

describe("省略号只留给用户起的名字（#481）", () => {
  it("text-overflow: ellipsis 只出现在白名单里的选择器上", () => {
    const found: string[] = [];
    for (const [path, css] of Object.entries(sheets)) {
      const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, selectors, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/text-overflow\s*:\s*ellipsis/.test(body)) continue;
        for (const selector of selectors.split(",").map((s) => s.trim().replace(/\s+/g, " "))) {
          if (!ALLOWED.has(selector)) found.push(`${path} ${selector}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it(".k-label 本身不截断", () => {
    const rule = cssRule(ui, ".k-label");
    expect(rule["text-overflow"]).toBeUndefined();
    expect(rule["white-space"]).toBeUndefined();
  });
});
