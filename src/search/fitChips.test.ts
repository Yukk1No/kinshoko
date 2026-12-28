// 查找框放不下全部条件标签时（#222）：末尾的放得下几个就显示几个，其余收进前面的“+n”。
import { afterEach, describe, expect, it, vi } from "vitest";
import { chipsThatFit, fitChips, LEAD_ICON, leadRoom } from "./fitChips";

const space = { gap: 6, more: 40 };

it("放得下全部时全显示，不要“+n”", () => {
  expect(fitChips([60, 80], 146, space)).toBe(2);
  expect(fitChips([], 0, space)).toBe(0);
});

it("放不下时从末尾数起，给“+n”留出位置", () => {
  // 40 + 6 + 80 = 126 放得下最后一个；再加 6 + 60 就超了。
  expect(fitChips([60, 80], 140, space)).toBe(1);
  expect(fitChips([50, 50, 50, 50], 40 + 6 + 50 + 6 + 50, space)).toBe(2);
});

it("最后一个也放不下时全部收进“+n”", () => {
  expect(fitChips([300], 120, space)).toBe(0);
  expect(fitChips([60, 80], 20, space)).toBe(0);
});

describe("最前面写着文件夹时", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  /** jsdom 不排版：查找框宽 `width`，每个条件 60，精确查找 32，纸签 `lead`。 */
  const search = (width: number, chips: number, lead: number) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("is-condition")) return 60;
      if (this.classList.contains("k-exact")) return 32;
      return this.classList.contains("search-lead") ? lead : 0;
    });
    const el = document.createElement("div");
    el.innerHTML = `<span class="search-lead"></span><ul class="search-chips">${'<li class="k-token is-condition"></li>'.repeat(chips)}</ul><span class="k-exact"></span>`;
    document.body.append(el);
    return el;
  };

  it("没有条件时，放大镜、整句提示与精确查找以外都给它；英文的提示更长", () => {
    expect(leadRoom(search(600, 0, 0))).toBe(600 - 32 - LEAD_ICON - 94);
    expect(leadRoom(search(600, 0, 0), false, "en")).toBe(600 - 32 - LEAD_ICON - 122);
    // 开始打字时宽度不变，纸签不跟着跳。
    expect(leadRoom(search(600, 0, 0), true)).toBe(600 - 32 - LEAD_ICON - 94);
  });

  it("地方只够写名字时，名字比整句提示要紧", () => {
    expect(leadRoom(search(240, 0, 0))).toBe(240 - 32 - LEAD_ICON - 80);
  });

  it("再窄也给它留一颗图标", () => {
    expect(leadRoom(search(120, 2, 0))).toBe(32);
    expect(leadRoom(search(120, 0, 0))).toBe(32);
  });

  it("有条件时先给条件留位置，条件最多先占四成；没在打字的输入框让到 48", () => {
    expect(leadRoom(search(600, 2, 0))).toBe(600 - 32 - LEAD_ICON - 48 - 120);
    expect(leadRoom(search(600, 9, 0))).toBe(600 - 32 - LEAD_ICON - 48 - 240);
  });

  it("条件再多，也先留 120 写名字", () => {
    expect(leadRoom(search(300, 9, 0))).toBe(120);
  });

  it("打字时输入框回到 80，条件收进“+n”", () => {
    const el = search(400, 2, 160);
    expect(chipsThatFit(el)).toBe(2);
    expect(chipsThatFit(el, undefined, true)).toBe(1);
  });

  it("还没排版时不限", () => {
    expect(leadRoom(null)).toBe(Infinity);
    expect(leadRoom(search(0, 2, 0))).toBe(Infinity);
  });
});
