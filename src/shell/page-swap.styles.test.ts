import { describe, expect, it } from "vitest";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import sheet from "./page-swap.css?raw";

const css = flatCss(sheet);
const sheets = ".app-workspace:is([data-swap], [data-swap-under]) > .app-body > :not(.inspector)";
const top = ".app-workspace[data-swap]";
const bottom = ".app-workspace[data-swap-under]";

describe("图片页和订阅页折返", () => {
  it("两向共用位移和透明度过渡，只有新显示的页面需要起点", () => {
    expect(css).not.toMatch(/@keyframes|animation:/);
    expect(cssRule(css, sheets).transition).toBe(
      "transform var(--t-slow) var(--ease), opacity var(--t-slow) var(--ease)",
    );
    expect(cssRule(css, `${top} > .app-body > :not(.inspector)`)["--swap-away"]).toBe("translateY(48px)");
    expect(cssRule(css, `${bottom} > .app-body > :not(.inspector)`)["--swap-away"]).toBe("translateY(-32px)");
    const away = "{ opacity: 0; transform: var(--swap-away, none); }";
    expect(css).toContain(
      `@starting-style { .app-workspace[data-swap="in"] > .app-body > *, .app-workspace[data-swap-under="return"] > .app-body > :not(.inspector) ${away}`,
    );
    expect(css).toContain(
      `.app-workspace[data-swap="out"] > .app-body > *, .app-workspace[data-swap-under="leave"] > .app-body > :not(.inspector) ${away}`,
    );
  });

  it("详情只淡入淡出，Dock 晚一拍进、先退，带着作品换页不翻", () => {
    const inspector = cssRule(css, `${top} > .app-body > .inspector`);
    expect(inspector.transition).toContain("opacity var(--swap-fade) var(--ease)");
    expect(inspector["--swap-away"]).toBeUndefined();
    expect(css).toContain(
      '@starting-style { .app-workspace[data-swap="in"] .pw-dock-bar { opacity: 0; transform: translateY(24px); }',
    );
    expect(cssRule(css, '.app-workspace[data-swap="in"] .pw-dock-bar').transition).toContain(
      "var(--spring) var(--t-fast)",
    );
    expect(cssRule(css, '.app-workspace[data-swap="out"] .pw-dock-bar')).toMatchObject({
      opacity: "0",
      transform: "translateY(24px)",
      transition: expect.stringContaining("var(--t-fast) var(--ease)"),
    });
    expect(
      cssRule(
        css,
        '.app-column[data-swap-over] > .app-workspace > .app-body > :not(.inspector, [data-collapsed="true"])',
      ),
    ).toMatchObject({
      transition: "none",
      transform: "none",
      opacity: "1",
    });
  });

  it("减弱动效只过渡透明度，Dock 不另做位移", () => {
    const reduced = css.split("@media (prefers-reduced-motion: reduce) {")[1];
    expect(cssRule(reduced.trim(), sheets)).toMatchObject({
      "--swap-away": "none",
      transition: "opacity var(--t-calm) var(--ease)",
    });
    expect(reduced).toContain("--swap-fade: var(--t-calm)");
    expect(reduced).not.toContain("translateY");
    expect(css.split("@media (prefers-reduced-motion: no-preference) {")[0]).not.toContain(".pw-dock-bar");
  });
});
