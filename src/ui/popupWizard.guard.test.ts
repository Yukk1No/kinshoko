import { describe, expect, it } from "vitest";
import menuCss from "./menu.css?raw";
import uiCss from "./ui.css?raw";
import paperCss from "./paper-controls.css?raw";
import tokensCss from "../styles/tokens.css?raw";
import menuSource from "./Menu.tsx?raw";
import pickerSource from "./PickerPopover.tsx?raw";
import segmentedSource from "./SegmentedControl.tsx?raw";
import smartDialog from "../library/SmartFolderDialog.tsx?raw";
import smartOutcome from "../library/SmartFolderOutcome.tsx?raw";
import saveDestination from "../library/SaveDestination.tsx?raw";
import saveFolderField from "../library/SaveFolderField.tsx?raw";
import saveLibraryField from "../library/SaveLibraryField.tsx?raw";
import pickerField from "./PickerField.tsx?raw";
import settingsList from "./SettingsList.tsx?raw";
import checkbox from "./Checkbox.tsx?raw";
import dialogShell from "./DialogShell.tsx?raw";
import dockCss from "./ui-dock.css?raw";
import settingsCss from "../settings/settings.css?raw";
import settingsPanel from "../settings/SettingsPanel.tsx?raw";
import backupFileSettings from "../settings/BackupFileSettings.tsx?raw";
import selectionFolderPicker from "../library/SelectionFolderPicker.tsx?raw";
import uiText from "../../src-tauri/src/ui_text.rs?raw";
import { cssRule } from "./cssRule";
import {
  allDecls,
  type Exemption,
  type Hit,
  jsxTree,
  Layers,
  menuKeycaps,
  menuScrolls,
  menuStructure,
  nativeControls,
  repoFiles,
  settingsWindows,
  settle,
  usages,
} from "./popupWizard.scan";

// 向导弹窗与多选项弹出菜单的系统规范（design/ui-system/components.md「菜单」「选择浮层」「分段控件」，
// interface-text-rules.md）：能机器判断的几条写成检查，防止退回去。
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });
const locales = import.meta.glob<string>("../i18n/locales/zh-CN/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const decls = allDecls(repoFiles(sheets, "src/ui"));
const tree = jsxTree(repoFiles(sources, "src/ui"));
const layers = new Layers(decls, tree);

/** 命中正好等于登记的例外：多一处是新增违规，少一处是登记过期。`use` 写该换成哪个原语。 */
function expectSettled(hits: readonly Hit[], exemptions: readonly Exemption[], use: string) {
  const { fresh, stale } = settle(hits, exemptions);
  expect(fresh, use).toEqual([]);
  expect(stale, "登记的旧位置已经改掉，删掉这几条例外").toEqual([]);
}

const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const px = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(tokensCss)?.[1]);

// 过渡例外：蓝图 Item 226 点名、还没迁走的旧位置，写明由哪个包退役；迁完这里会变红，删掉对应一行。
// radio 只留在成组的详细选择里；抽出共用的选择组以后，这几处也从这里退出。
const NATIVE_CHOICES: Exemption[] = [
  {
    file: "src/library/TrashControls.tsx",
    scope: "TrashControls",
    prop: "select",
    reason: "TODO(#226 B)：回收站的图库筛选换成 Select",
  },
  {
    file: "src/library/ImportBarParts.tsx",
    scope: "ImportPlanDialog",
    prop: "input[type=radio]",
    reason: "TODO(#226 A)：从 Eagle 导入“删过的图”的详细选择，换成共用的选择组",
  },
  {
    file: "src/library/LegacyNameMigrationPanel.tsx",
    scope: "LegacyNameWizard",
    prop: "input[type=radio]",
    reason: "TODO(#226 A)：旧名逐组选择，换成共用的选择组",
  },
  {
    file: "src/subscriptions/artistOptions.tsx",
    scope: "BacklogCards",
    prop: "input[type=radio]",
    count: 3,
    reason: "TODO(#226 C)：已有作品收多少（全部、最近几张、不收）的详细选择，换成共用的选择组",
  },
];

describe("原生下拉与单选", () => {
  it("业务界面不写原生 select、radio，也不写算不出类型的 input", () => {
    const hits = nativeControls(tree.elements).filter((hit) => hit.prop !== "input[type=checkbox]");
    expectSettled(
      hits,
      NATIVE_CHOICES,
      "下拉用 Select 或 PickerField，短的几选一用 SegmentedControl，勾选用 CheckItem",
    );
  });
});

const TODO_MENU_ICON = "TODO(#226 C)：同一层的其他行带图标，等 A 的菜单行接口合并后补上图标";
const MENU_ROWS: Exemption[] = [
  { file: "src/viewer/ViewerDock.tsx", scope: "ViewerDock", prop: "menu-icon", count: 2, reason: TODO_MENU_ICON },
  { file: "src/pixiv/ArtistHeroCard.tsx", scope: "HeroMenu", prop: "menu-icon", count: 2, reason: TODO_MENU_ICON },
  { file: "src/pixiv/LibraryMenu.tsx", scope: "LibraryChoices", prop: "menu-icon", reason: TODO_MENU_ICON },
  { file: "src/pixiv/compass/libraries.tsx", scope: "LibraryChoiceItems", prop: "menu-icon", reason: TODO_MENU_ICON },
  { file: "src/desktop/CapturePreview.tsx", scope: "CaptureViewer", prop: "menu-icon", reason: TODO_MENU_ICON },
  { file: "src/desktop/PinMenu.tsx", scope: "PinMenuItems", prop: "menu-icon", reason: TODO_MENU_ICON },
];

describe("右键菜单永不滚动", () => {
  it("菜单浮层、列表与菜单行不写会竖着滚的 overflow（含两个值的简写），也不套滚动区", () => {
    expectSettled(menuScrolls(decls), [], "菜单放不下时拆成子菜单，长名单用 PickerPopover");
    expect(menuSource).not.toMatch(/ScrollArea/);
  });

  it("菜单里不套滚动区，禁用原因不写在行尾，同一层的行要么都有图标要么都没有", () => {
    expectSettled(menuStructure(tree.elements), MENU_ROWS, "长名单用 PickerPopover；禁用原因用 MenuItem 的 reason");
  });

  it("滚轮在菜单上被拦下，不带动背景", () => {
    expect(menuSource).toMatch(/addEventListener\("wheel", blockMenuWheel, \{ passive: false \}\)/);
  });
});

describe("菜单的三列扫描标尺", () => {
  it("左槽固定 20 px", () => {
    expect(cssRule(menuCss, "[data-k-level] .k-item-ind")).toMatchObject({ width: "20px", flex: "none" });
  });

  it("快捷键是柔和的纯文字：不画描边方框、不加底色", () => {
    const kbd = cssRule(uiCss, ".k-kbd");
    expect(kbd["box-shadow"]).toBeUndefined();
    expect(kbd["border-radius"]).toBeUndefined();
    expect(kbd.border ?? "0").toBe("0");
    expect(kbd.background ?? "none").toBe("none");
    expect(kbd.color).toBe("var(--ink-2)");
    expectSettled(menuKeycaps(decls), [], "菜单里的快捷键用 MenuItem 的 kbd，不另加底色、边框、圆角");
  });

  it("禁用项的原因只放悬停提示", () => {
    expect(menuSource).toMatch(/title=\{reason\}/);
  });

  it("危险项悬停是极浅暖红底", () => {
    const selector =
      '[data-k-level][data-k-input="pointer"] .k-item.is-danger[data-k-hover],\n[data-k-level][data-k-input="keyboard"] .k-item.is-danger[data-highlighted]';
    expect(cssRule(menuCss, selector).background).toBe("var(--danger-soft)");
  });
});

describe("选择浮层", () => {
  const picker = cssRule(paperCss, ".k-popup.k-picker");

  it("限高 min(360px, 60vh)，四边离窗口至少 12 px，宽 220–272", () => {
    expect(picker["max-height"]).toMatch(/^min\(360px, 60vh/);
    expect(picker.width).toBe("clamp(220px, var(--anchor-width, 0px), 272px)");
    expect(pickerSource).toMatch(/collisionPadding=\{12\}/);
  });

  it("同心圆角：外 12、内边距 5、行 7", () => {
    expect(picker.padding).toBe("var(--picker-pad)");
    expect(cssRule(paperCss, ".k-picker-row")["border-radius"]).toBe("var(--r-ctl-in)");
    expect(px("--r") - px("--picker-pad")).toBe(px("--r-ctl-in"));
  });

  it("名单在滚动区里，查找框与注脚不跟着滚；满 8 项自动出现查找框", () => {
    expect(pickerSource).toMatch(/<ScrollArea lane="menu" className="k-picker-scroll">/);
    expect(pickerSource).toMatch(/PICKER_SEARCH_FROM = 8/);
    expect(pickerSource).toMatch(/escapeKey\(event\)/);
  });

  it("树形缩进每层 16 px，配竖向引导线；张数右对齐等宽", () => {
    expect(cssRule(paperCss, ".k-picker-icon")["margin-left"]).toBe("calc(var(--depth, 0) * 16px)");
    expect(cssRule(paperCss, ".k-picker-row::before").background).toContain("var(--tree-guide)");
    // 宽度不是 16 的整倍数：否则缩放取整时右端多一条线，穿过图标。
    expect(cssRule(paperCss, ".k-picker-row::before").width).toBe("calc(var(--depth, 0) * 16px - 8px)");
    expect(cssRule(paperCss, ".k-picker-count")).toMatchObject({
      "margin-left": "auto",
      "font-variant-numeric": "tabular-nums",
    });
  });
});

describe("分段滑块", () => {
  it("纸感档：无框底槽 10、内边距 3、滑块 7（同心），滑块浮起", () => {
    expect(cssRule(paperCss, ".k-seg.is-paper")).toMatchObject({
      padding: "3px",
      "border-radius": "var(--r-ctl)",
      background: "var(--seg-track)",
      "box-shadow": "none",
    });
    expect(px("--r-ctl") - 3).toBe(px("--r-ctl-in"));
    expect(cssRule(paperCss, ".k-seg.is-paper > .k-seg-thumb")["box-shadow"]).toBe("var(--seg-lift)");
    expect(cssRule(paperCss, ".k-seg-count")["font-variant-numeric"]).toBe("tabular-nums");
  });

  it("语义是单选组，方向键在段间换选", () => {
    expect(segmentedSource).toMatch(/from "@base-ui\/react\/radio-group"/);
  });
});

describe("弹窗里不用孤零零的单选", () => {
  it("智能文件夹对话框的收图范围不用单选卡片，也不和下拉框同时控制一个字段", () => {
    for (const source of [smartDialog, smartOutcome]) {
      expect(source).not.toMatch(/k-radio-card|type="radio"/);
      expect(source).not.toMatch(/<Select\b/);
    }
    // 只有一个选项时是一枚下拉胶囊；有一个能并排的具体范围时才是两格分段。
    expect(smartDialog).toMatch(/segment \? \(/);
  });

  it("挑文件夹（保存位置、加入文件夹）走选择浮层，不用下拉", () => {
    expect(selectionFolderPicker).toMatch(/<PickerPopover\b/);
    for (const source of [saveFolderField, saveLibraryField]) expect(source).toMatch(/<PickerField\b/);
    expect(pickerField).toMatch(/<PickerPopover\b/);
    expect(saveDestination).not.toMatch(/<Select\b/);
    expect(saveDestination).toMatch(/<SaveLibraryField\b/);
    expect(saveDestination).toMatch(/<SaveFolderField\b/);
  });
});

describe("保存位置", () => {
  it("触发器不拼磁盘路径：路径只在重名时进浮层的次要小字", () => {
    expect(saveLibraryField.match(/libraryPathHint\(/g)).toHaveLength(1);
    expect(saveLibraryField).toMatch(/twin && libraryPathHint\(/);
    expect(saveLibraryField).toMatch(/shown=\{shown\?\.name \?\?/);
  });

  it("字段下面不复述去处", () => {
    expect(saveDestination).not.toMatch(/putIn"|save-final-position/);
    for (const [path, css] of Object.entries(sheets)) expect(css, path).not.toMatch(/save-final-position/);
    for (const [path, source] of Object.entries(locales)) expect(source, path).not.toMatch(/"放到：/);
  });
});

/** 画成边框的写法：`border` 有宽度，或一圈 1 px 以上的内描边。 */
const outlined = (rule: Record<string, string>) =>
  /\b[1-9]\d*px/.test(rule.border ?? "") || /inset 0 0 0 [1-9]/.test(rule["box-shadow"] ?? "");

describe("表单里的选择浮层", () => {
  it("以整个字段为锚，往上开时不压住字段名", () => {
    expect(pickerField).toMatch(/anchor=\{anchor\.current\?\.closest<HTMLElement>\("\.k-field"\)/);
  });
});

describe("设置与向导不套娃", () => {
  it("托盘没有描边，直接落在纸底上；组、行和行下内容不再各画一层", () => {
    const tray = cssRule(dockCss, ".k-tray");
    expect(tray).toMatchObject({
      background: "var(--paper-1)",
      "border-radius": "var(--r-group)",
      "box-shadow": "none",
    });
    expect(cssRule(dockCss, ".k-tray > * + *::before")).toMatchObject({
      inset: "0 14px auto",
      background: "var(--paper-rule)",
    });
    for (const [, selector] of code(settingsCss).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const name = selector.trim();
      if (!/\.k-set-(?:group|list|row|row-main|row-below(?:-clip|-body)?)$/.test(name)) continue;
      const rule = cssRule(settingsCss, name);
      expect(outlined(rule), name).toBe(false);
      expect(rule["border-top"] ?? "0", name).toBe("0");
      if (!/k-set-row$/.test(name)) expect(rule.background, name).toBeUndefined();
    }
    expect(cssRule(settingsCss, ".k-set-row-main > .k-list-icon").background).toBe("none");
  });

  it("设置组和勾选列表共用这一个托盘，托盘里不再放一组", () => {
    expect(settingsList).toMatch(/className="k-list k-tray k-set-list"/);
    expect(checkbox).toMatch(/<div className="k-tray">/);
    expectSettled(layers.nestedTrays(), [], "一块托盘里只放行；要分组就并排放两块托盘");
    // 行下方展开的勾选列表沿用这一行的底，不再起一块。
    expect(cssRule(settingsCss, ".k-set-row-below-body .k-tray").background).toBe("none");
  });

  it("任何位置都不套三层描边", () => {
    const FRAMES: Exemption[] = [
      {
        file: "src/desktop/DeskLayout.tsx",
        scope: "Diagram",
        prop: "frames",
        count: 2,
        reason: "排布示意图：小方框画的是屏幕与参考图本身，不是界面分组",
      },
    ];
    expectSettled(layers.tripleFrames(), FRAMES, "去掉中间那层框：分组用 k-tray，行之间只画一条线");
  });

  it("托盘里的勾选行 44 px 高，整行都是热区", () => {
    expect(cssRule(uiCss, ".k-tray > .k-check-item > .k-check-label")).toMatchObject({
      width: "auto",
      "min-height": "44px",
    });
    expect(cssRule(uiCss, ".k-tray > .k-check-item > .k-check-label::after")).toMatchObject({
      position: "absolute",
      inset: "0",
    });
  });
});

describe("弹窗不叠罗汉", () => {
  it("设置里选的备份文件在设置窗里恢复，不再叠一个大对话框", () => {
    expect(backupFileSettings).toMatch(/chooseBackupFile\("settings"\)/);
    expect(settingsPanel).toMatch(/usePackageRequest\("settings"\)/);
    expect(settingsPanel).toMatch(/inSettings/);
  });

  it("设置里的入口在设置窗里换页，不另开一个大窗口", () => {
    const WINDOWS: Exemption[] = [
      {
        file: "src/App.tsx",
        scope: "MainWindow",
        prop: "settings-window",
        reason: "TODO(#226 A)：旧名整理换成设置窗里的二级页",
      },
      {
        file: "src/library/EagleSmartFolderReport.tsx",
        scope: "Entry",
        prop: "settings-window",
        reason: "TODO(#226 A)：智能文件夹转换报告换成设置窗里的二级页",
      },
    ];
    expectSettled(settingsWindows(tree.elements), WINDOWS, "用 SettingsSubpage 在设置窗里换页");
    const SHORT: Exemption[] = [
      {
        file: "src/settings/BackupFileSettings.tsx",
        scope: "LibraryChooser",
        prop: "DialogShell",
        reason: "只勾选备份哪些图库的小表单",
      },
    ];
    const dialogs = usages(tree.elements, "DialogShell").filter((hit) => hit.file.startsWith("src/settings/"));
    expectSettled(dialogs, SHORT, "用 SettingsSubpage 在设置窗里换页");
  });

  it("必须叠一层时，底下那层压暗并轻微模糊", () => {
    expect(
      dialogShell.match(/<(?:Dialog|BaseAlertDialog)\.Backdrop className="k-backdrop" forceRender \/>/g),
    ).toHaveLength(2);
    // 遮罩与对话框同一档层级，才按挂上的先后叠：第二层的遮罩盖得住第一层的对话框。
    expect(cssRule(dockCss, ".k-backdrop")["z-index"]).toBe(cssRule(dockCss, ".k-dialog")["z-index"]);
    expect(code(dockCss)).toMatch(
      /> \.k-backdrop \{\s*background: var\(--overlay-stacked\);\s*backdrop-filter: var\(--overlay-stacked-blur\);/,
    );
    expect(tokensCss).toMatch(/--overlay-stacked: rgba\(30, 26, 24, 0\.34\);/);
    expect(tokensCss).toMatch(/--overlay-stacked-blur: blur\(2px\);/);
  });
});

/** 界面文字：中文资源里的每一条，加上 Rust 画的托盘、对话框与钉图文字。 */
const uiTexts = [
  ...Object.entries(locales).flatMap(([path, source]) =>
    [...source.matchAll(/\b(\w+):\s*"((?:[^"\\\n]|\\.)*)"/g)].map(([, key, value]) => ({
      name: `${path.replace("../i18n/locales/zh-CN/", "")} ${key}`,
      value,
    })),
  ),
  ...[...uiText.replace(/^\s*\/\/.*$/gm, "").matchAll(/"((?:[^"\\]|\\[\s\S])*)"/g)].map(([, value]) => ({
    name: "ui_text.rs",
    value,
  })),
];
const HALF_COLON = /[\u4e00-\u9fff）」”》]\s*:/;

describe("中文后不混英文半角冒号", () => {
  it("中文界面文字里，汉字或全角括号、引号后面的冒号是全角的", () => {
    expect(uiTexts.some((entry) => entry.name === "ui_text.rs" && /打开/.test(entry.value))).toBe(true);
    expect(uiTexts.filter((entry) => HALF_COLON.test(entry.value))).toEqual([]);
  });

  it("时间、比例、网址、盘符不受影响", () => {
    for (const text of ["图库: {name}", "（可选）: 名称", "“旧名” : 新名"])
      expect(HALF_COLON.test(text), text).toBe(true);
    for (const text of ["12:30 备份", "比例 16:9", "https://example.com", "D:\\图库", "放到图库", "原因：{error}"])
      expect(HALF_COLON.test(text), text).toBe(false);
  });
});

// 真实应用的脚本不进 CI，旧写法只会在手动跑时才发现；这里读它们的源码，规则与正反样例在 e2e/lib/picker.mjs 旁边。
describe("真实应用的脚本用共享的选择驱动", () => {
  const driver = Object.values(
    import.meta.glob<{
      staleDrivers: (source: string) => { rule: string; line: number; snippet: string }[];
      NOT_DRIVERS: string[];
    }>("../../e2e/lib/picker.mjs", { eager: true }),
  )[0];
  const scripts = import.meta.glob<string>(["../../e2e/**/*.mjs", "../../scripts/perf/*.mjs"], {
    query: "?raw",
    import: "default",
    eager: true,
  });

  it("没有原生 select、按序号取选项、模拟 change，也不把原生钉图当网页查", () => {
    const files = Object.entries(scripts)
      .map(([path, source]) => ({ file: path.replace("../../", ""), source }))
      .filter(({ file }) => !driver.NOT_DRIVERS.includes(file));
    expect(files.map(({ file }) => file)).toContain("e2e/save-destination.helpers.mjs");
    expect(files.map(({ file }) => file)).toContain("scripts/perf/capture-timing.mjs");
    const found = files.flatMap(({ file, source }) =>
      driver.staleDrivers(source).map((hit) => `${file}:${hit.line} ${hit.rule} ${hit.snippet}`),
    );
    expect(found, "改用 e2e/lib/picker.mjs 的 createPicker").toEqual([]);
  });
});

// 左对齐的行首不放全角左引号：它让一行看起来往里缩了半个字（interface-text-rules.md）。
// 下面是存量，多是悬停提示、读屏名称与芯片（芯片自带外框，引号不会显得内缩）；新加的界面文字不能再这样开头。
const LEADING_QUOTE_KNOWN = new Set([
  "backup.ts missed",
  "backup.ts missedNever",
  "backup.ts unavailable",
  "backup.ts noneReadable",
  "backup.ts skippedName",
  "common.ts libraryFailure",
  "errors/domain.ts libraryName",
  "library.ts stillAll",
  "search.ts quoted",
  "subscriptions.ts quoted",
  "subscriptions.ts placesIn",
  "subscriptions.ts placesInMore_other",
  "tags.ts aliasesLabel",
  "tags.ts label",
  "tagSettings.ts externalLabel",
  "tagSettings.ts displayName",
  "tagSettings.ts newAlias",
  "tagSettings.ts sourceLang",
  "wall.ts libraryUnavailable_other",
  "workspace.ts name",
]);

describe("行首不放全角左引号", () => {
  const leading = uiTexts.filter((entry) => /^[「“]/.test(entry.value));

  it("中文界面文字不以「或“开头（存量除外）", () => {
    expect(leading.filter((entry) => !LEADING_QUOTE_KNOWN.has(entry.name))).toEqual([]);
  });

  it("存量名单只减不增，也没有已经改掉的条目", () => {
    const present = new Set(leading.map((entry) => entry.name));
    expect([...LEADING_QUOTE_KNOWN].filter((entry) => !present.has(entry))).toEqual([]);
    expect(LEADING_QUOTE_KNOWN.size).toBeLessThanOrEqual(20);
  });
});
