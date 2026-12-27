// 查找框最前面的纸签放不下时先收什么（design/ui-system/main-window-material.md“顶栏”）：条件 → 范围 → 名字。
import { describe, expect, it } from "vitest";
import { fitLead } from "./fitLead";

// 图标、箭头与留白 54，名字 52，范围 70，三个条件，“3 个条件”52。
const pieces = { frame: 54, name: 52, scope: 70, terms: [24, 58, 64], count: 52 };

describe("地方不够时依次收起", () => {
  it.each([
    [369, { name: true, scope: true, terms: 3, count: false }],
    [368, { name: true, scope: true, terms: 2, count: false }],
    [328, { name: true, scope: true, terms: 1, count: false }],
    [260, { name: true, scope: true, terms: 0, count: true }],
    [254, { name: true, scope: true, terms: 0, count: false }],
    [192, { name: true, scope: false, terms: 0, count: false }],
    [97, { name: false, scope: false, terms: 0, count: false }],
  ])("%i px", (room, fit) => {
    expect(fitLead(pieces, room)).toEqual(fit);
  });

  it("越窄写得越少，不会重新多出来", () => {
    let last = Infinity;
    for (let room = 500; room > 0; room--) {
      const fit = fitLead(pieces, room);
      const written = (fit.name ? 1 : 0) + (fit.scope ? 2 : 0) + (fit.count ? 1 : 0) + fit.terms * 4;
      expect(written).toBeLessThanOrEqual(last);
      last = written;
    }
  });

  it("没有条件时不写“0 个条件”", () => {
    const fit = fitLead({ ...pieces, terms: [], count: 0 }, 193);
    expect(fit).toEqual({ name: true, scope: true, terms: 0, count: false });
  });
});

describe("范围不可用、未连接", () => {
  const state = { ...pieces, scope: 60 };
  it("地方再多也不写条件", () => {
    expect(fitLead(state, 900, true)).toEqual({ name: true, scope: true, terms: 0, count: false });
  });
  it("先收名字，提醒留到最后", () => {
    expect(fitLead(state, 174, true)).toEqual({ name: false, scope: true, terms: 0, count: false });
    expect(fitLead(state, 113, true)).toEqual({ name: false, scope: false, terms: 0, count: false });
  });
});
