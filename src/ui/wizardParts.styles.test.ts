import { expect, it } from "vitest";
import backup from "../backup/backup-file.css?raw";
import create from "../library/CreateLibrary.tsx?raw";
import restore from "../backup/BackupFileRestore.tsx?raw";
import welcome from "../shell/welcome.css?raw";
import subscriptions from "../subscriptions/subscriptions.css?raw";
import firstRun from "../subscriptions/FirstRunDialog.tsx?raw";
import eagle from "../library/ImportBarParts.tsx?raw";
import legacy from "../library/LegacyNameMigrationPanel.tsx?raw";
import artistOptions from "../subscriptions/artistOptions.tsx?raw";
import picker from "../library/LibraryPicker.tsx?raw";
import eagleReport from "../library/EagleSmartFolderReport.tsx?raw";
import choiceGroup from "./ChoiceGroup.tsx?raw";
import dialogs from "./dialogs.css?raw";
import dock from "./ui-dock.css?raw";
import ui from "./uiCss";
import { cssRule } from "./cssRule";

const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

it("路径槽内只用无框轻按钮，内圆角扣掉四周间隙", () => {
  const slots = Object.entries(sources).flatMap(([path, source]) =>
    [...source.matchAll(/<div className=\{.create-library-path[^>]*>([\s\S]*?)<\/div>/g)].map(([, slot]) => ({
      path,
      slot,
    })),
  );
  // 路径槽只在 FolderField 里画，新建、移动、导入与恢复都用它。
  expect(slots.map(({ path }) => path)).toEqual(["../library/FolderField.tsx"]);
  for (const { slot } of slots) expect(slot).toMatch(/<button[^>]*className="[^"]*\bis-quiet\b/);
  for (const source of [create, restore]) expect(source).toMatch(/<FolderField\b/);
  expect(cssRule(ui, ".k-btn.is-quiet")["--k-lift"]).toBe("none");
  expect(cssRule(welcome, ".create-library-path > .k-btn")["border-radius"]).toBe(
    "calc(var(--path-radius) - var(--path-gap))",
  );
});

it("带说明的单选（从 Eagle 导入、确认旧名称）是一块托盘里的整行，不逐项画框；选中的一行换浅强调底", () => {
  for (const source of [eagle, legacy]) {
    expect(source).toMatch(/<ChoiceGroup\b/);
    expect(source).not.toContain("k-radio-card");
  }
  expect(choiceGroup).toContain('className="k-radio-cards k-tray"');
  expect(artistOptions).not.toContain("k-tray");
  expect(dialogs).not.toContain("is-detailed");
  const row = cssRule(dialogs, ".k-radio-card");
  expect(row.padding).toBe("12px 14px");
  expect(row["box-shadow"]).toBeUndefined();
  // 分隔线用托盘那道，只把起点移到文字：左内边距 14 + 圆圈 16 + 间距。
  expect(cssRule(dialogs, ".k-radio-cards > .k-radio-card + .k-radio-card::before")).toEqual({
    inset: "0 14px auto calc(14px + 16px + var(--radio-gap))",
  });
  expect(cssRule(dialogs, ".k-radio-card.is-on")).toEqual({ background: "var(--accent-soft)" });
  expect(cssRule(dialogs, ".k-fieldset:has(> .k-radio-cards) > legend").padding).toBe("0 0 var(--dialog-gap-in)");
});

it("名单落在托盘上：没有外框、没有图标底色，行间只有托盘那道线", () => {
  for (const source of [picker, eagle, eagleReport]) expect(source).toMatch(/className="k-list k-tray/);
  // 样式表里没有给“只写 k-list”留的外框，所以全部界面都要带上托盘。
  for (const [path, source] of Object.entries(sources))
    expect(source, path).not.toMatch(/className="k-list(?! k-tray)(?:"| )/);
  const list = cssRule(ui, ".k-list");
  for (const key of ["background", "box-shadow", "border", "border-radius"]) expect(list[key]).toBeUndefined();
  const listRow = cssRule(ui, ".k-list-row");
  expect(listRow.padding).toBe("8px 14px");
  expect(listRow["border-top"]).toBeUndefined();
  expect(cssRule(ui, ".k-list-icon").background).toBeUndefined();
  expect(dialogs).not.toContain("eagle-libraries");
});

it("欢迎页的入口在一块托盘里各占一整行，自己没有框，只有首选图标用深底", () => {
  expect(picker).toMatch(/className="welcome-choices k-tray"/);
  const row = cssRule(welcome, ".welcome-choice");
  expect(row.background).toBe("transparent");
  expect(row["box-shadow"]).toBeUndefined();
  expect(cssRule(welcome, ".welcome-choice-tile").background).toBeUndefined();
  expect(cssRule(welcome, ".welcome-choice.is-main .welcome-choice-tile").background).toBe("var(--ink)");
  // 托盘会裁切：焦点环画在行内。
  expect(cssRule(welcome, ".welcome-choice:focus-visible")["outline-offset"]).toBe("var(--focus-inset)");
});

it("首次建库的整页表单没有外框，字段走纸面外观", () => {
  expect(create).toMatch(/className="create-library k-paper"/);
  const form = cssRule(welcome, ".create-library");
  for (const key of ["background", "box-shadow", "border-radius", "padding"]) expect(form[key]).toBeUndefined();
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

it("首次订阅说明的分隔线从第二列文字开始，不和托盘的线叠用", () => {
  expect(cssRule(ui, ".k-text-dividers > li + li::before")).toMatchObject({
    "grid-column": "2 / -1",
    height: "1px",
    background: "var(--line)",
  });
  expect(firstRun).toMatch(/<ul className="[^"]*k-text-dividers/);
  expect(eagle).not.toContain("k-text-dividers");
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

it("强制颜色模式下单选回到系统外观：阴影画的圆圈会被去掉", () => {
  const forced = dialogs.match(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/)?.[1];
  expect(forced).toBeDefined();
  const radio = cssRule(forced as string, '.k-radio-card input[type="radio"]');
  expect(radio.appearance).toBe("auto");
  expect(radio["box-shadow"]).toBe("none");
});

it("带说明的单选里，文字列可以收窄，没有空格的长标签名在行内折，不撑宽托盘", () => {
  expect(cssRule(dialogs, ".k-radio-card > span")).toMatchObject({ "min-width": "0", "overflow-wrap": "anywhere" });
});

it("dialog action surfaces distinguish leaving, advancing, committing and destroying", () => {
  expect(cssRule(ui, ".k-btn.is-quiet")["--k-face"]).toBe("transparent");
  expect(cssRule(ui, ".k-btn")["--k-face"]).toBe("var(--btn-face)");
  expect(cssRule(ui, ".k-btn.is-primary")["--k-face"]).toBe("var(--btn-primary-face)");
  expect(cssRule(ui, ".k-btn.is-danger")["--k-face"]).toBe("var(--btn-danger-face)");
  for (const kind of ["primary", "danger"])
    expect(cssRule(ui, `.k-btn.is-${kind}`)["--k-lift-hover"]).toBe(`var(--btn-${kind}-lift-hover)`);
});

it("对话框里的纸面按钮用亮一档的面，夜间也从纸底上分得出来；无底、墨色、红色各用自己的面", () => {
  // `:where` 不加特异性：只盖过 `.k-btn` 的默认面，不盖过 .is-quiet、.is-primary、.is-danger。
  expect(cssRule(dock, ":where(.k-dialog) .k-btn")).toEqual({
    "--k-face": "var(--btn-paper-face)",
    "--k-face-hover": "var(--btn-paper-face-hover)",
    "--k-face-press": "var(--btn-paper-face-press)",
  });
});
