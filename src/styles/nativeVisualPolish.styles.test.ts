import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import { flatCss } from "../test/flatCss";
import dialogs from "../ui/dialogs.css?raw";
import dialogsTasks from "../ui/dialogs-tasks.css?raw";
import empty from "../ui/empty-state.css?raw";
import toast from "../ui/toast.css?raw";
import desk from "../desktop/desk-groups.css?raw";
import smartFolders from "../library/smart-folders.css?raw";
import directory from "../pixiv/artist-directory.css?raw";
import sidebar from "../shell/sidebar.css?raw";
import settings from "../settings/settings.css?raw";
import ui from "../ui/uiCss";
import wall from "../wall/wall.css?raw";
import base from "./base.css?raw";

// 真机 2 倍图里看出来的对齐、折行与图标明暗：jsdom 不做布局，这里锁住起作用的声明。
const rule = (css: string, selector: string) => cssRule(flatCss(css), selector);
const px = (value: string | undefined) => Number.parseFloat(value ?? "");

describe("图标平时画实", () => {
  it("Kubai 停在动作第 0 帧的图标，除悬停与键盘聚焦外都不淡", () => {
    const css = flatCss(base);
    const solid =
      '.kubai-line:not([data-kubai-trigger]:not(:disabled, [aria-disabled="true"]):is(:hover, :focus-visible) *) [data-vc]';
    expect(rule(base, solid).opacity).toBe("1");
    // 减弱动效时悬停也不播动作，不能露出第 0 帧。
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.kubai-line \[data-vc\]\s*\{\s*opacity: 1/);
  });
});

describe("左边线对齐", () => {
  it("参考组整栏读取失败的原因与空状态的说明同一左边", () => {
    const inline = (value: string | undefined) => px(value?.split(" ").at(-1));
    expect(px(rule(desk, ".reference-groups .side-scroll:has(> .k-retry)")["padding-left"])).toBe(
      inline(rule(sidebar, ".side-scroll").padding) + inline(rule(empty, ".k-empty.is-list").padding),
    );
  });

  it("对象头里有折叠开关时图标齐顶，展开不往下掉", () => {
    expect(rule(dialogs, ".k-object-summary:has(.k-more)")["align-items"]).toBe("flex-start");
  });

  it("“新建分组”的文字与分组名同在 40：按钮左内边距 8 + 图标 14 + 间距", () => {
    expect(8 + 14 + px(rule(dialogsTasks, ".k-group-new > .k-btn").gap)).toBe(40);
  });

  it("参考组页的日期、两块的头与图都从 16 起，沙色托盘里的也是", () => {
    const inline = (value: string | undefined) => px(value?.split(" ")[1]);
    expect(inline(rule(desk, ".desk-line").padding)).toBe(16);
    expect(inline(rule(desk, ".desk-stick").padding)).toBe(16);
    expect(inline(rule(desk, ".desk-sheet").padding)).toBe(16);
    expect(inline(rule(desk, ".desk-day-plates").margin)).toBe(16);
    // 托盘自己从 8 起，再空 8。
    expect(inline(rule(desk, ".desk-tray").margin) + inline(rule(desk, ".desk-tray").padding)).toBe(16);
    expect(
      inline(rule(desk, ".desk-stick.is-tray").padding) +
        inline(rule(desk, ".desk-stick.is-tray > .desk-shelf-head").padding),
    ).toBe(16);
    // 空状态自带 2。
    expect(inline(rule(desk, ".desk-page-note").padding) + inline(rule(empty, ".k-empty.is-list").padding)).toBe(16);
  });

  it("设置行下方的文字链接不带句子里的那段左空，窄行里也与名称对齐", () => {
    expect(rule(ui, ".k-link")["margin-left"]).toBeUndefined();
    expect(rule(dialogsTasks, ".k-task-sub > button")["margin-left"]).toBe("10px");
    expect(flatCss(settings)).toMatch(
      /@container settings-row \(min-width: 280px\) and \(max-width: 440px\)\s*\{.*?\.k-set-row-main:has\(> \.k-list-icon\) \+ \.k-set-row-below[^{]*\{\s*padding-left: calc\(12px \+ var\(--h-sm\) \+ 12px\)/,
    );
  });

  it("Eagle 报告的图标盒与名称首行同高，不往下沉", () => {
    expect(rule(smartFolders, ".eagle-report-row > .k-list-icon").height).toBe("20px");
  });
});

describe("折叠开关", () => {
  const summary = rule(settings, ".k-more > summary");
  it("不用浏览器的三角，换成展开时转 90 度的细箭头，时长与曲线取令牌", () => {
    expect(summary["list-style"]).toBe("none");
    expect(rule(settings, ".k-more > summary::-webkit-details-marker").display).toBe("none");
    expect(rule(settings, ".k-more > summary > .kubai-icon").transition).toBe("transform var(--t) var(--ease)");
    expect(rule(settings, ".k-more[open] > summary > .kubai-icon").transform).toBe("rotate(90deg)");
  });

  it("展开的说明与开关的文字同一左边：箭头 12 + 间距", () => {
    expect(px(rule(settings, ".k-more > p")["padding-left"])).toBe(12 + px(summary.gap));
  });

  it("不去掉焦点环", () => {
    expect(flatCss(settings)).not.toMatch(/\.k-more[^{]*\{[^}]*outline/);
  });
});

describe("勾与文字同高", () => {
  it("下拉与菜单的勾外面那层不按行内文字排，不被行高顶高", () => {
    expect(rule(ui, ".k-item-ind > span").display).toBe("flex");
  });
});

describe("最小窗口放大后仍够得到", () => {
  it("显示名的查找框不比所在的一栏宽", () => {
    expect(rule(settings, ".k-search")["min-width"]).toBe("min(240px, 100%)");
  });

  it("二级页的返回按钮放不下时折行，不压到关闭按钮；很矮时整页一起滚，底栏的主按钮到得了", () => {
    const css = flatCss(settings);
    expect(css).toMatch(/\.k-set-page-head\.is-sub > \.k-set-back\s*\{[^}]*height: auto;[^}]*white-space: normal;/);
    expect(css).toMatch(/@media \(max-height: 340px\)\s*\{\s*\.k-set-subpage\s*\{\s*display: block;/);
  });
});

describe("放得下就不折、不挤", () => {
  it("轻提示的标题折行时两行差不多长", () => {
    expect(rule(toast, ".k-toast-title")["text-wrap"]).toBe("balance");
  });

  it("显示名的筛选项自成一行，“对应”的字段与按钮之间留空", () => {
    expect(rule(settings, ".k-set-filters").flex).toBe("1 0 100%");
    expect(px(rule(settings, ".tag-identity-correct").gap)).toBe(8);
  });

  it("画师名录顶行谁都不收窄，下拉按内容宽", () => {
    expect(rule(directory, ".pw-dir-top > *").flex).toBe("none");
    expect(rule(directory, ".pw-dir-top > .k-select").width).toBe("auto");
  });

  it("画师列表的图库按钮不按百分比限宽，宽时两列定宽让各行对齐", () => {
    expect(rule(directory, '.pw-dir-card[data-mode="list"] .pw-dir-foot .pw-library-chip')["max-width"]).toMatch(/px$/);
    expect(flatCss(directory)).toMatch(
      /@container \(width >= 640px\)\s*\{\s*\.pw-dir-card\[data-mode="list"\]\s*\{\s*grid-template-columns: auto minmax\(0, 1fr\) \d+px \d+px/,
    );
  });

  it("回收站顶上的一行上面留 12，下面用图片墙的 12，不贴着顶栏", () => {
    expect(rule(wall, ".trash-bar")).toMatchObject({ padding: "12px 16px 0" });
    expect(rule(wall, ".trash-bar").height).toBeUndefined();
  });
});
