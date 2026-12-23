import { afterEach, expect, it, vi } from "vitest";
import tokens from "../../styles/tokens.css?raw";
import { parseCssRgb, resolveExitTheme } from "./colors";

afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.dataset.theme;
});

/** 令牌的日间、夜间值。 */
const token = (name: string, theme: "light" | "dark") => {
  const pair = new RegExp(`${name}:\\s*light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(tokens)!;
  return parseCssRgb(pair[theme === "light" ? 1 : 2]);
};

// 读不到计算样式时用的备用色抄自令牌（tokens.styles.test.ts 登记了这几处）；令牌改了，这里要跟着改。
it.each(["light", "dark"] as const)("%s：移走动画的备用色与 --surface、--card、--veil 相同", (theme) => {
  document.documentElement.dataset.theme = theme;
  const unread = { color: "", backgroundColor: "", borderTopColor: "", borderColor: "" } as CSSStyleDeclaration;
  vi.spyOn(window, "getComputedStyle").mockReturnValue(unread);
  const resolved = resolveExitTheme(document.body);
  expect(resolved.dark).toBe(theme === "dark");
  expect(resolved.surfaceRgb).toEqual(token("--surface", theme));
  expect(parseCssRgb(resolved.cardCss)).toEqual(token("--card", theme));
  expect(parseCssRgb(resolved.veilCss)).toEqual(token("--veil", theme));
});
