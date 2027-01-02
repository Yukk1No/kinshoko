import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { useTranslation } from "react-i18next";
import { GraduationCap, MessageCircle, PanelBottomClose, Pin, Power, Scaling, Tags } from "kubai-icons-react/line";
import type { GuideStep } from "../bindings/GuideStep";
import type { SettingsSource } from "../bindings/SettingsSource";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { ShortcutAction } from "../bindings/ShortcutAction";
import { errorText } from "../ipc";
import { useShellSettings, type ShellSettings } from "../shell/useShellSettings";
import { SharedPersonalApproxSettings } from "../search/SharedPersonalApproxSettings";
import { LegacyNameEntry, LegacyNamePage } from "../library/LegacyNameMigrationPanel";
import { EagleSmartFolderEntry, EagleSmartFolderReportPage } from "../library/EagleSmartFolderReport";
import { SharedTagGroupsSettings } from "../library/SharedTagGroupsSettings";
import { TagNamePanel } from "../library/TagNamePanel";
import { TagIdentityPanel } from "../library/TagIdentityPanel";
import { ApplicationSettingsBackup } from "./ApplicationSettingsBackup";
import { TagDisplaySettings } from "./TagDisplaySettings";
import { InterfaceLanguageSetting } from "./InterfaceLanguageSetting";
import { BackupSettings } from "./Backup";
import { BackupFileRestore } from "../backup/BackupFileRestore";
import { closePackage, closeSettingsPackage, usePackageRequest } from "../backup/kinshokoFile";
import { BackupFileSettings } from "./BackupFileSettings";
import { AutoTaggingSettings } from "./AutoTaggingSettings";
import { UpdateSection } from "../Update";
import { useDiagnosticsReport } from "../RuntimeSupport";
import { Segmented } from "../ui/Segmented";
import { DialogSwap } from "../ui/DialogHeight";
import { ScrollArea } from "../ui/ScrollArea";
import { SettingsGroup, SettingsPage, SettingsRow } from "../ui/SettingsList";
import { Switch } from "../ui/Switch";
import { UI_SCALE_LEVELS } from "../shell/uiScale";
import { Select } from "../ui/Select";
import { tabName, tabsWith, type SettingsTab } from "./settingsTabs";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { KeysPage } from "./SettingsKeysPage";
import { SafetyPage } from "./SettingsSafetyPage";
import { DiagPage } from "./SettingsDiagPage";
import { SettingsLoading, SettingsNav } from "./SettingsLoading";
import { GuidePage } from "../guide/GuidePage";
import { SubscriptionSettings } from "../subscriptions/SubscriptionSettings";

export type { SettingsTab };

/** 选反馈类型的页面，和 README 的“反馈”是同一个地址。 */
const FEEDBACK_URL = "https://github.com/Yukk1No/kinshoko/issues/new/choose";

type TagView = "names" | "groups" | "approx" | "mapping" | "appearance";
/** 从某一页的一行点进去的二级页，占住右栏；不在设置窗上再叠对话框。值同入口按钮的 `data-subpage-entry`。 */
type Subpage = "legacyNames" | "eagleReport" | "guide";
const TAG_VIEWS: TagView[] = ["names", "groups", "approx", "mapping", "appearance"];

type Props = {
  onRestored?: () => void;
  /** 本设备登记了资料库（设置 › 打标的状态行）。 */
  hasLibrary?: boolean;
  /** 主窗口持有的设置提交模型（#321）：关掉再打开设置也共用一个队列。没有时设置页自己建一个。 */
  settings?: ShellSettings;
  /** 应用壳设置保存后的结果（只在没有传入 `settings` 时用），主窗口据此更新（例如相近标签来源标记）。 */
  onChange?: (view: ShellSettingsView) => void;
  /** 打开时所在的分页。 */
  initialTab?: SettingsTab;
  /** 打开时在 标签 › 显示名 里定位并展开的统一标签（#182）。 */
  initialTagFocus?: string;
  /** 打开时直接进哪个二级页；教程走完后点“更多功能”用。 */
  initialSubpage?: "guide";
  /** 导航底部的版本，例如“Kinshoko 0.1.2”。 */
  version?: string | null;
  /** 安全模式（主窗口持有）；没有时安全分页只说明行为。 */
  safe?: boolean;
  /** 查询资料库用的安全模式：关闭要等后端确认才放开（`SafeLens`）。没有时按开启处理。 */
  lensSafe?: boolean;
  onSafeMode?: () => void;
  /** 界面缩放档位（主窗口持有，#173）；没有时通用分页不显示这一项。 */
  uiScale?: number;
  onUiScale?: (percent: number) => void;
  /** 订阅状态（主窗口持有）；没有时不显示订阅分页。 */
  subscriptions?: { status: SubscriptionStatus; onStatus: (status: SubscriptionStatus) => void } | null;
  /** 自动标签里“查看”没有完成的图（#475）：关掉设置，回到图片墙筛出这些图。 */
  onShowUnfinishedTagging?: () => void;
  /** 新手教程里“练一次”“接着做”：关掉设置，开始教程。没有时不显示教程入口。 */
  onPractise?: (step: GuideStep | null) => void;
  /** 正在从备份文件恢复或写入旧名称：这时不能关设置、不能切页。 */
  onBusyChange?: (busy: boolean) => void;
};

/**
 * 程序设置（#98）：竖排八个分页——通用、快捷键、标签、自动标签（#143）、备份、安全、更新、诊断。
 * 每项一行：图标 · 名称 · 一句描述 · 右侧控件。行为与原来的各节相同，只是重新归位。
 */
export function SettingsPanel({
  settings: shared,
  onChange,
  onRestored,
  hasLibrary = false,
  initialTab = "general",
  initialTagFocus,
  initialSubpage,
  version,
  safe,
  lensSafe = true,
  onSafeMode,
  uiScale,
  onUiScale,
  subscriptions,
  onShowUnfinishedTagging,
  onPractise,
  onBusyChange,
}: Props) {
  const { t } = useTranslation("settings");
  const settings = useShellSettings(shared, onChange);
  const { view, loadError, error, generation: settingsGeneration } = settings;
  const setError = settings.showError;
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [tagView, setTagView] = useState<TagView>("names");
  const reportError = (e: unknown) => setError(errorText(e));
  const diagnostics = useDiagnosticsReport(reportError);

  // 从备份页选的备份文件在右栏里恢复；关掉设置或切到别的页就算放弃。
  const restoring = usePackageRequest("settings");
  const [subpage, setSubpage] = useState<Subpage | null>(initialSubpage ?? null);
  // 每次进入都是新的一页：退场的旧页还没淡完就又进来时，也不接着用上次的草稿。
  const visit = useRef(0);
  const enterSubpage = (page: Subpage) => {
    visit.current++;
    setSubpage(page);
  };
  const [subpageBusy, setSubpageBusy] = useState(false);
  useEffect(() => closeSettingsPackage, []);
  const reportSubpageBusy = (busy: boolean) => {
    setSubpageBusy(busy);
    onBusyChange?.(busy);
  };
  // 从二级页返回后焦点回到进去的那个按钮；旧名称全部确认后那一行没有了，落在当前分页的标签上。
  const root = useRef<HTMLElement>(null);
  const cameFrom = useRef<Subpage | null>(null);
  const leaveSubpage = () => {
    cameFrom.current = subpage;
    setSubpage(null);
  };
  useEffect(() => {
    if (subpage !== null || cameFrom.current === null) return;
    const entry = root.current?.querySelector<HTMLElement>(`[data-subpage-entry="${cameFrom.current}"]`);
    cameFrom.current = null;
    (entry ?? root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  }, [subpage]);

  /** 提交一项改动；返回是否成功，失败时说明原因，界面留在已接受的设置上。 */
  const apply = settings.submit;

  if (view === null) return <SettingsLoading error={loadError} onRetry={settings.retryLoad} />;
  const toggle = (
    kind: "autostart" | "closeToTray" | "pinEdgeContrast" | "showApproxSource",
    Icon: typeof Power,
    title: string,
    hint: string,
  ) => (
    <SettingsRow icon={<Icon size={16} strokeWidth={1.75} trigger="none" />} title={title} hint={hint}>
      <Switch label={title} checked={view[kind]} onCheckedChange={(on) => void apply({ kind, on })} />
    </SettingsRow>
  );
  const restore = async (source: SettingsSource, fingerprint: string) => {
    const restored = await settings.restore(source, fingerprint);
    onRestored?.();
    return restored;
  };
  // 只渲染当前页，退场由 DialogSwap 保留旧元素。keepMounted 不能省：否则旧页一转为未选中，Tabs.Panel 就自己卸载，淡出看不到。
  const panel = (value: SettingsTab, children: ReactNode) =>
    value !== tab ? null : (
      <Tabs.Panel keepMounted value={value} className="k-set-page">
        {children}
      </Tabs.Panel>
    );
  const page = (value: SettingsTab, children: ReactNode) =>
    panel(
      value,
      <SettingsPage title={tabName(value)}>
        {error !== null && (
          <p className="k-error-text is-boxed" role="alert">
            {error}
          </p>
        )}
        {children}
      </SettingsPage>,
    );

  const showRestore = tab === "backup" && restoring?.kind === "backup";
  const deeper = showRestore || subpage !== null;

  return (
    <section ref={root} className="k-settings" aria-label={t("label")}>
      <Tabs.Root
        value={tab}
        onValueChange={(next) => {
          if (subpageBusy) return;
          closeSettingsPackage();
          setSubpage(null);
          setTab(next as SettingsTab);
          setRecording(null);
          setError(null);
        }}
        orientation="vertical"
        className="k-set-body"
      >
        <SettingsNav>
          <ScrollArea lane="menu" className="k-set-tabs-area">
            <Tabs.List className="k-set-tabs" aria-label={t("tabsLabel")} activateOnFocus>
              <Tabs.Indicator className="k-set-tab-indicator" />
              {tabsWith(!!subscriptions).map((entry) => (
                <Tabs.Tab key={entry.value} value={entry.value} className="k-set-tab" data-kubai-trigger>
                  {entry.icon}
                  <span className="k-label">{tabName(entry.value)}</span>
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </ScrollArea>
          <span className="k-grow" />
          {version && <p className="k-set-version">{version}</p>}
        </SettingsNav>
        {/* 序号按含订阅的完整顺序算：订阅状态晚到时，当前页的序号不变，不会多播一次交替。 */}
        {/* 二级页是所在分页的下一层：序号落在这一页和后一页之间，进入时往前、返回时往回。 */}
        <DialogSwap step={tabsWith(true).findIndex((entry) => entry.value === tab) + (deeper ? 0.5 : 0)} axis="y">
          {subpage === "eagleReport"
            ? panel("general", <EagleSmartFolderReportPage key={visit.current} safe={lensSafe} onBack={leaveSubpage} />)
            : subpage === "guide" && onPractise
              ? panel(
                  "general",
                  <GuidePage
                    key={visit.current}
                    captureKey={
                      view.shortcuts.find((one) => one.action === "capture" && !one.problem)?.accelerator ?? null
                    }
                    onPractise={onPractise}
                    onBack={leaveSubpage}
                  />,
                )
              : page(
                  "general",
                  <>
                    <SettingsGroup label={t("general.group")}>
                      {toggle("autostart", Power, t("general.autostart"), t("general.autostartHint"))}
                      {toggle(
                        "closeToTray",
                        PanelBottomClose,
                        t("general.closeToTray"),
                        view.closeToTray ? t("general.closeToTrayOn") : t("general.closeToTrayOff"),
                      )}
                      <InterfaceLanguageSetting onError={setError} />
                      {uiScale !== undefined && onUiScale && (
                        <SettingsRow
                          icon={<Scaling size={16} strokeWidth={1.75} trigger="none" />}
                          title={t("general.uiScale")}
                          hint={t("general.uiScaleHint")}
                        >
                          <Select
                            label={t("general.uiScale")}
                            value={String(uiScale)}
                            onChange={(value) => onUiScale(Number(value))}
                            options={UI_SCALE_LEVELS.map((percent) => ({
                              value: String(percent),
                              label: `${percent}%`,
                            }))}
                            fit
                          />
                        </SettingsRow>
                      )}
                    </SettingsGroup>
                    <SettingsGroup label={t("general.pinsGroup")}>
                      {toggle("pinEdgeContrast", Pin, t("general.pinEdge"), t("general.pinEdgeHint"))}
                    </SettingsGroup>
                    <EagleSmartFolderEntry safe={lensSafe} onOpen={() => enterSubpage("eagleReport")} />
                    {onPractise && (
                      <SettingsGroup label={t("guide.title")}>
                        <SettingsRow
                          icon={<GraduationCap size={16} strokeWidth={1.75} trigger="none" />}
                          title={t("guide.row")}
                          hint={t("guide.rowHint")}
                        >
                          <button
                            type="button"
                            className="k-btn is-sm"
                            data-subpage-entry="guide"
                            onClick={() => enterSubpage("guide")}
                          >
                            <span className="k-label">{t("guide.open")}</span>
                          </button>
                        </SettingsRow>
                      </SettingsGroup>
                    )}
                    <SettingsGroup label={t("general.feedbackGroup")}>
                      <SettingsRow
                        icon={<MessageCircle size={16} strokeWidth={1.75} trigger="none" />}
                        title={t("general.feedback")}
                        hint={t("general.feedbackHint")}
                      >
                        <button
                          type="button"
                          className="k-btn is-sm"
                          onClick={() => window.open(FEEDBACK_URL, "_blank", "noreferrer")}
                        >
                          <span className="k-label">{t("general.feedbackOpen")}</span>
                        </button>
                      </SettingsRow>
                    </SettingsGroup>
                  </>,
                )}
          {page(
            "keys",
            <KeysPage
              view={view}
              recording={recording}
              setRecording={setRecording}
              apply={apply}
              pauseShortcuts={settings.pauseShortcuts}
              onError={setError}
            />,
          )}
          {subpage === "legacyNames"
            ? panel(
                "tags",
                <LegacyNamePage key={visit.current} onBack={leaveSubpage} onBusyChange={reportSubpageBusy} />,
              )
            : page(
                "tags",
                <>
                  <Segmented<TagView>
                    paper
                    className="k-set-seg"
                    label={t("tags.viewLabel")}
                    value={tagView}
                    onChange={setTagView}
                    options={TAG_VIEWS.map((value) => ({ value, label: t(`tags.view.${value}`) }))}
                  />
                  {tagView === "appearance" && (
                    <TagDisplaySettings
                      key={`appearance/${settingsGeneration}`}
                      display={settings.tagDisplay}
                      onChange={settings.changeTagDisplay}
                    />
                  )}
                  {tagView === "names" && (
                    <>
                      <TagNamePanel key={`names/${settingsGeneration}`} focus={initialTagFocus} />
                      <LegacyNameEntry onOpen={() => enterSubpage("legacyNames")} />
                    </>
                  )}
                  {tagView === "groups" && (
                    <SharedTagGroupsSettings key={`groups/${settingsGeneration}`} onError={reportError} />
                  )}
                  {tagView === "approx" && (
                    <>
                      <SettingsGroup label={t("tags.approxGroup")}>
                        {toggle("showApproxSource", Tags, t("tags.showSource"), t("tags.showSourceHint"))}
                      </SettingsGroup>
                      <SharedPersonalApproxSettings key={`approx/${settingsGeneration}`} onError={reportError} />
                    </>
                  )}
                  {tagView === "mapping" && <TagIdentityPanel key={`identity/${settingsGeneration}`} />}
                </>,
              )}
          {page(
            "tagging",
            <AutoTaggingSettings
              key={`tagging/${settingsGeneration}`}
              hasLibrary={hasLibrary}
              onShowUnfinished={onShowUnfinishedTagging}
            />,
          )}
          {showRestore
            ? panel(
                "backup",
                <BackupFileRestore
                  key={restoring.view.preview.packageId + restoring.view.path}
                  view={restoring.view}
                  onClose={closePackage}
                  restoreSettings={restore}
                  inSettings
                  onBusyChange={reportSubpageBusy}
                />,
              )
            : page(
                "backup",
                <>
                  <BackupFileSettings />
                  <ApplicationSettingsBackup restore={restore} />
                  <BackupSettings />
                </>,
              )}
          {page("safety", <SafetyPage view={view} safe={safe} onSafeMode={onSafeMode} apply={apply} />)}
          {subscriptions &&
            panel(
              "subscriptions",
              <SubscriptionSettings
                status={subscriptions.status}
                onStatus={subscriptions.onStatus}
                safe={safe}
                error={error}
                onError={setError}
              />,
            )}
          {page(
            "update",
            <UpdateSection
              version={version ?? null}
              channel={view.updateChannel}
              onChannel={(channel) => apply({ kind: "updateChannel", channel })}
            />,
          )}
          {page("diag", <DiagPage view={view} diagnostics={diagnostics} setError={setError} apply={apply} />)}
        </DialogSwap>
      </Tabs.Root>
    </section>
  );
}
