import { describe, expect, it } from "vitest";

// 图标规则（design/ui-system/icons.md）里能机器判断的部分。
const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 还没换成 Kubai 的旧文件。新文件不能再从 lucide-react 引入；换完一个就从这里删一个。
const LUCIDE_ALLOWLIST = new Set<string>([
  "src/RuntimeSupport.tsx",
  "src/Update.tsx",
  "src/desktop/CaptureHistoryPanel.tsx",
  "src/desktop/CaptureOverlay.tsx",
  "src/desktop/GroupNameForm.tsx",
  "src/desktop/PinMenu.tsx",
  "src/library/CreateLibrary.tsx",
  "src/library/ImportBar.tsx",
  "src/library/ImportBarParts.tsx",
  "src/library/ImportCards.tsx",
  "src/library/LegacyNameMigrationPanel.tsx",
  "src/library/LegacyNameNotice.tsx",
  "src/library/LibraryPicker.tsx",
  "src/library/SaveDestination.tsx",
  "src/library/SelectionBar.tsx",
  "src/library/SelectionPanel.tsx",
  "src/library/SidebarPane.tsx",
  "src/library/TagAliasEditor.tsx",
  "src/library/TagGroupsPane.tsx",
  "src/library/TagGroupsRow.tsx",
  "src/library/TagGroupsRows.tsx",
  "src/library/TagNamePanel.tsx",
  "src/library/TagPanel.tsx",
  "src/library/WorkspacePane.tsx",
  "src/library/WorkspacePaneRows.tsx",
  "src/library/WorkspaceProviderSection.tsx",
  "src/search/SearchBox.tsx",
  "src/search/TagGroupPicker.tsx",
  "src/search/TermView.tsx",
  "src/search/tagLabel.tsx",
  "src/settings/ApplicationSettingsBackup.tsx",
  "src/settings/AutoTaggingSettings.tsx",
  "src/settings/Backup.tsx",
  "src/settings/InterfaceLanguageSetting.tsx",
  "src/settings/SettingsDiagPage.tsx",
  "src/settings/SettingsPanel.tsx",
  "src/settings/SettingsSafetyPage.tsx",
  "src/settings/TagDisplaySettings.tsx",
  "src/settings/settingsTabs.tsx",
  "src/shell/EmptyWorkspace.tsx",
  "src/shell/Rail.tsx",
  "src/subscriptions/ArtistDialog.tsx",
  "src/subscriptions/FirstRunDialog.tsx",
  "src/subscriptions/SubscriptionSettings.tsx",
  "src/subscriptions/SubscriptionsEmpty.tsx",
  "src/subscriptions/artistOptions.tsx",
  "src/tagging/TaggingActivity.tsx",
  "src/tags/TagChip.tsx",
  "src/tags/UntranslatedRename.tsx",
  "src/ui/Combobox.tsx",
  "src/ui/ImportButton.tsx",
  "src/ui/Menu.tsx",
  "src/ui/Select.tsx",
  "src/ui/Toast.tsx",
  "src/ui/WarnIcon.tsx",
  "src/viewer/CropDock.tsx",
  "src/viewer/ViewerBar.tsx",
  "src/viewer/ViewerParts.tsx",
  "src/wall/DensityIsland.tsx",
  "src/wall/Wall.tsx",
  "src/wall/WallCard.tsx",
  "src/wall/WallMenu.tsx",
  "src/workspace/WallEmptyAction.tsx",
  "src/workspace/WorkspaceInspector.tsx",
  "src/workspace/WorkspaceSidebar.tsx",
  "src/workspace/WorkspaceTopbar.tsx",
]);

// 线宽不在 1.75 / 2 两档里的既有图标，各写理由。
const STROKE_ALLOWLIST: Record<string, string> = {
  "src/pixiv/PixivCardCorners.tsx: Check 2.5":
    "已收角标里 12 px 的勾，比 2 粗一档以便在缩略图上看清（既有设计，改动需负责人看图）",
};

// 同目录的文件键以 `./` 开头，其余以 `../` 开头；统一成仓库里的路径。
const srcPath = (key: string) => key.replace(/^\.\//, "src/ui/").replace(/^\.\.\//, "src/");

const LUCIDE_IMPORT = /from\s+["']lucide-react["']/;
const KUBAI_SPECIFIER = /from\s+["'](kubai-icons-react[^"']*)["']/g;
const KUBAI_LINE_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["']kubai-icons-react\/line["']/g;
const STROKES = new Set(["1.75", "2"]);

/** 文件里从 kubai-icons-react/line 引入的组件名（含 `as` 改名后的名字）。 */
export function kubaiNames(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(KUBAI_LINE_IMPORT)) {
    for (const part of match[1].split(",")) {
      const item = part.trim().replace(/^type\s+/, "");
      if (!item) continue;
      const [name, alias] = item.split(/\s+as\s+/);
      names.push(alias ?? name);
    }
  }
  return names;
}

/** 一个文件里违反图标规则的地方，形如 `Check strokeWidth 2.5`。 */
export function iconProblems(source: string): string[] {
  const problems: string[] = [];
  for (const match of source.matchAll(KUBAI_SPECIFIER)) {
    if (match[1] !== "kubai-icons-react/line") problems.push(`import ${match[1]}`);
  }
  for (const name of kubaiNames(source)) {
    for (const element of source.matchAll(new RegExp(`<${name}\\b([^>]*?)/?>`, "gs"))) {
      const props = element[1];
      if (/\{\.\.\./.test(props)) continue;
      const stroke = props.match(/strokeWidth=\{?"?([^"}\s]+)/)?.[1];
      if (stroke && !STROKES.has(stroke)) problems.push(`${name} ${stroke}`);
      if (/\b(?:color|variant)=/.test(props)) problems.push(`${name} color/variant`);
      if (!/\btrigger=/.test(props)) problems.push(`${name} no trigger`);
    }
  }
  return problems;
}

describe("图标护栏", () => {
  it("lucide-react 只留在登记过的旧文件里", () => {
    const found = Object.entries(sources)
      .filter(([, source]) => LUCIDE_IMPORT.test(source))
      .map(([key]) => srcPath(key));
    const unlisted = found.filter((key) => !LUCIDE_ALLOWLIST.has(key));
    const stale = [...LUCIDE_ALLOWLIST].filter((key) => !found.includes(key));
    expect({ unlisted, stale }, "新界面从 kubai-icons-react/line 引入；换完的文件从登记表里删掉").toEqual({
      unlisted: [],
      stale: [],
    });
  });

  it("Kubai 图标只用线性风格；不传 color / variant；线宽 1.75 或 2；写明 trigger", () => {
    const problems = Object.entries(sources).flatMap(([key, source]) =>
      iconProblems(source).map((problem) => `${srcPath(key)}: ${problem}`),
    );
    const unlisted = problems.filter((problem) => !(problem in STROKE_ALLOWLIST));
    const stale = Object.keys(STROKE_ALLOWLIST).filter((entry) => !problems.includes(entry));
    expect(
      { unlisted, stale },
      '能点的控件里传 trigger="parent" 并给控件加 data-kubai-trigger，别处传 trigger="none"（design/ui-system/icons.md）',
    ).toEqual({ unlisted: [], stale: [] });
  });

  it("扫描规则认得出违规写法", () => {
    const bad = [
      'import { Folder } from "kubai-icons-react";',
      'import { Gear as Cog } from "kubai-icons-react/line";',
      '<Cog size={16} strokeWidth={1.5} trigger="none" />',
      '<Cog size={16} color="red" trigger="none" />',
      "<Cog size={16} strokeWidth={2} />",
    ].join("\n");
    expect(iconProblems(bad)).toEqual(["import kubai-icons-react", "Cog 1.5", "Cog color/variant", "Cog no trigger"]);
    expect(
      iconProblems('import { X } from "kubai-icons-react/line";\n<X size={12} strokeWidth={2} trigger="parent" />'),
    ).toEqual([]);
  });
});
