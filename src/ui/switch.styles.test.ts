import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
import css from "./ui.css?raw";

describe("Switch", () => {
  it("关态在浅色滑轨内描出轮廓", () => {
    expect(cssRule(css, ".k-switch")).toMatchObject({
      background: "var(--line-2)",
      "box-shadow": "inset 0 0 0 1px var(--ink-3)",
    });
  });

  it("开态沿用复选框的强调色内线", () => {
    expect(cssRule(css, ".k-switch[data-checked]")).toMatchObject({
      background: "var(--accent)",
      "box-shadow": "inset 0 0 0 1px color-mix(in srgb, var(--accent-strong) 45%, transparent)",
    });
  });

  it("圆钮与滑条把手共用纸白底色", () => {
    expect(cssRule(css, ".k-switch-thumb").background).toBe("var(--knob)");
  });
});
