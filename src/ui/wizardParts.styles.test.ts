import { expect, it } from "vitest";
import create from "../library/CreateLibrary.tsx?raw";
import restore from "../backup/BackupFileRestore.tsx?raw";
import welcome from "../shell/welcome.css?raw";
import dialogs from "./dialogs.css?raw";
import ui from "./ui.css?raw";
import { cssRule } from "./cssRule";

it("路径槽内只用无框轻按钮，内圆角扣掉四周间隙", () => {
  for (const source of [create, restore]) {
    const slots = [...source.matchAll(/<div className=\{.create-library-path[^>]*>([\s\S]*?)<\/div>/g)];
    expect(slots.length).toBeGreaterThan(0);
    for (const [, slot] of slots) expect(slot).toMatch(/<button[^>]*className="[^"]*\bis-quiet\b/);
  }
  expect(cssRule(ui, ".k-btn.is-quiet")["--k-lift"]).toBe("none");
  expect(cssRule(welcome, ".create-library-path > .k-btn")["border-radius"]).toBe(
    "calc(var(--path-radius) - var(--path-gap))",
  );
});

it("单选行之间用细线，选中只加底色", () => {
  for (const selector of [".k-radio-card", ".k-radio-card.is-on", ".k-radio-card:hover"]) {
    const rule = cssRule(dialogs, selector);
    expect(Object.keys(rule).filter((key) => /^(border(?!-radius)|box-shadow)/.test(key))).toEqual([]);
  }
  expect(cssRule(dialogs, ".k-radio-card.is-on").background).toBe("var(--accent-soft)");
  expect(cssRule(dialogs, ".k-radio-card + .k-radio-card::before").height).toBe("1px");
});
