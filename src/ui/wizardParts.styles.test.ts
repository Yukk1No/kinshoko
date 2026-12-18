import { expect, it } from "vitest";
import backup from "../backup/backup-file.css?raw";
import create from "../library/CreateLibrary.tsx?raw";
import restore from "../backup/BackupFileRestore.tsx?raw";
import welcome from "../shell/welcome.css?raw";
import subscriptions from "../subscriptions/subscriptions.css?raw";
import firstRun from "../subscriptions/FirstRunDialog.tsx?raw";
import eagle from "../library/ImportBarParts.tsx?raw";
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

it("未选的单选圈与勾选框空框同一圈 --ink-3，去掉卡片边框后仍过 3:1", () => {
  const flat = (value: string | undefined) => value?.replace(/\s+/g, " ");
  const radio = cssRule(dialogs, '.k-radio-card input[type="radio"]');
  const box = cssRule(ui, ".k-checkbox");
  expect(flat(radio["box-shadow"])).toBe(flat(box["box-shadow"]));
  expect(radio.background).toBe(box.background);
  expect(flat(box["box-shadow"])).toContain("var(--ink-3)");
});

it("移动图库窄时一栏，宽时按新位置的完整宽度决定是否另起一行", () => {
  expect(cssRule(welcome, ".move-fields")["container-type"]).toBe("inline-size");
  expect(welcome).toMatch(/@container \(min-width: 400px\)\s*\{\s*\.move-locations\s*\{[^}]*flex-wrap: wrap/);
  expect(cssRule(welcome, ".move-locations > .k-field:has(.create-library-path.is-set)")["flex-basis"]).toBe(
    "max-content",
  );
});

it("移动图库选好位置后路径完整换行，更改按钮独占下一行", () => {
  expect(cssRule(welcome, ".move-locations .create-library-path-text")).toMatchObject({
    "white-space": "normal",
    "overflow-wrap": "anywhere",
    overflow: "visible",
  });
  expect(cssRule(welcome, ".move-locations .create-library-path.is-set").display).toBe("grid");
  expect(cssRule(welcome, ".move-locations .create-library-path.is-set > button")["grid-column"]).toBe("1 / -1");
});

it("找到的 Eagle 图库只在相邻行文字之间画线", () => {
  expect(cssRule(dialogs, ".k-list.eagle-libraries")["box-shadow"]).toBe("none");
  expect(cssRule(dialogs, ".eagle-libraries > .k-list-row")["border-top"]).toBe("0");
  expect(cssRule(ui, ".k-text-dividers > li + li::before")).toMatchObject({
    "grid-column": "2 / -1",
    height: "1px",
    background: "var(--line)",
  });
});

it("pixiv 和 Eagle 共用从第二列开始的分隔线", () => {
  for (const source of [firstRun, eagle]) expect(source).toMatch(/<ul className="[^"]*k-text-dividers/);
  expect(cssRule(subscriptions, ".subs-first-run-points > li").display).toBe("grid");
  expect(subscriptions).not.toContain(".subs-first-run-points > li + li");
});

it("恢复图库只减轻参考组和偏好设置的标题", () => {
  expect(cssRule(backup, ".backup-file-secondary > legend.k-section-label")["font-weight"]).toBe("400");
  expect(
    restore
      .match(/<CheckList[^>]*className="backup-file-secondary"[^>]*>/g)
      ?.map((tag) => tag.match(/t\("(\w+)"\)/)?.[1]),
  ).toEqual(["groups", "settings"]);
});
