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

it("全窗回程层固定在视口，卡片底材在舞台端淡去，遮蔽仍独占后景之上的遮罩", () => {
  expect(cssRule(css, ".viewer-flight[data-window]").position).toBe("fixed");
  expect(cssRule(css, ".viewer-flier").background).not.toBe("var(--card)");
  expect(cssRule(css, '.viewer-flier[data-background="dark"]').background).toBe("var(--ground-dark)");
  expect(cssRule(css, '.viewer-flier[data-background="light"]').background).toBe("var(--ground-light)");
  expect(cssRule(css, '.viewer-flier[data-background="checker"]').background).toBe("transparent");
  expect(cssRule(css, ".viewer-flier::before").animation).toContain("viewer-card-out");
  expect(cssRule(css, ".viewer-flier::before").background).toBe("var(--card)");
  expect(cssRule(css, ".viewer-flier[data-returning]::before").animation).toContain("viewer-card-in");
  expect(css).not.toContain(".viewer-flier::after");
});
