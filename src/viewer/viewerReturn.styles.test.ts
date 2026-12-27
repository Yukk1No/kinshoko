import { expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import css from "./viewer.css?raw";

it("返回时幕布不等画幅落地，墙与飞行层都不拦截输入", () => {
  const land = cssRule(css, '.viewer[data-flight="land"]');
  expect(land.transition).toBe("opacity var(--t) var(--ease)");
  expect(land["pointer-events"]).toBe("none");
  expect(cssRule(css, ".viewer-flight")["pointer-events"]).toBe("none");
  expect(cssRule(css, "[data-wall-item][data-flying]").opacity).toBe("0");
});

it("没有落点时只在原处微缩淡出", () => {
  const fade = cssRule(css, '.viewer[data-flight="fade-out"]');
  expect(fade.opacity).toBe("0");
  expect(fade.scale).toBe("0.98");
  expect(fade.transition).toContain("scale var(--t) var(--ease)");
  expect(fade["pointer-events"]).toBe("none");
});
