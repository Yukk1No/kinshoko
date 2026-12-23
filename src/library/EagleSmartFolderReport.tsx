import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderSearch } from "kubai-icons-react/line";
import type { EagleSmartFolderReport } from "../bindings/EagleSmartFolderReport";
import type { EagleSmartFolderRuleIssue } from "../bindings/EagleSmartFolderRuleIssue";
import type { RegisteredLibrary } from "../bindings/RegisteredLibrary";
import { useBackendMirror, useBackendMirrors, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { logFailure } from "../runLog";
import {
  eagleSmartFolderReportsMirror,
  isIncomplete,
  rememberSeenReports,
  reportSignature,
  seenReports,
} from "../state/eagleSmartFolders";
import { workspaceStatusKey, workspaceStatusMirror } from "../state/library";
import { SMART_FOLDERS_VISIBLE } from "../state/smartFolders";
import { DialogShell } from "../ui/DialogShell";
import { Name } from "../ui/Name";
import { SettingsGroup, SettingsRow, SettingsSubpage } from "../ui/SettingsList";
import { NOTICE_ORDER, usePersistentToast } from "../ui/Toast";
import { describeEagleRule } from "./eagleRuleText";

/** 一个图库里条件不全的智能文件夹。 */
type LibraryReports = { library: RegisteredLibrary; reports: EagleSmartFolderReport[] };

const NO_LIBRARIES: string[] = [];

/**
 * 每个可用图库的 Eagle 转换报告，只留条件不全的智能文件夹。开关打开后第一次订阅一个图库就转换它
 * （docs/design/smart-folders.md 第 7 节）；主窗口一直订阅着，设置里的入口与侧栏共用同一份，不再转换。
 * 读不出的图库按没有报告算；`failures` 是各图库这次读取的失败，由主窗口记运行日志，不弹错误。
 */
export function useEagleSmartFolderReports(safe: boolean): { groups: LibraryReports[]; failures: Failure[] } {
  const workspace = useBackendMirror(workspaceStatusMirror, workspaceStatusKey(safe), SMART_FOLDERS_VISIBLE);
  const libraries = SMART_FOLDERS_VISIBLE
    ? (workspace.value?.libraries ?? []).filter((entry) => entry.unavailable === null).map((entry) => entry.library)
    : [];
  const snapshots = useBackendMirrors(
    eagleSmartFolderReportsMirror,
    libraries.length > 0 ? libraries.map((library) => library.id) : NO_LIBRARIES,
  );
  const groups = libraries
    .map((library, index) => ({ library, reports: (snapshots[index]?.value ?? []).filter(isIncomplete) }))
    .filter((entry) => entry.reports.length > 0);
  const failures = libraries.map((library, index) => ({
    libraryId: library.id,
    error: snapshots[index]?.error ?? null,
  }));
  return { groups, failures };
}

type Failure = { libraryId: string; error: unknown };

const logConversionFailure = (error: unknown) => logFailure("convert Eagle smart folders", error);

/** 一个图库的转换失败只记一次日志；读成功后复位（`useMirrorErrorReport`）。 */
function ConversionFailure({ error }: { error: unknown }) {
  useMirrorErrorReport(error, logConversionFailure);
  return null;
}

const seenListeners = new Set<() => void>();

/** 记下这些报告已看过，主窗口的提示随即收起。通知和设置两个入口都走这里。 */
function markSeen(groups: readonly LibraryReports[]) {
  rememberSeenReports(signatures(groups));
  for (const listener of seenListeners) listener();
}

const signatures = (groups: readonly LibraryReports[]) =>
  groups.flatMap(({ library, reports }) => reports.map((report) => reportSignature(library.id, report)));

/**
 * 主窗口里的 Eagle 智能文件夹报告：一条常驻提示（照旧名称待确认），点“查看”逐条列出没照原样转换的条件。
 * 从设置打开时不弹这个对话框，在设置窗里换页（`EagleSmartFolderReportPage`）。
 * 看过一次的报告重开程序后不再提示；Eagle 重新迁入后又有新的条件不全时再提示。挡板关着时什么都不读。
 */
export function EagleSmartFolderReports(props: { safe: boolean; hidden: boolean }) {
  if (!SMART_FOLDERS_VISIBLE) return null;
  return <Reports {...props} />;
}

function Reports({ safe, hidden }: { safe: boolean; hidden: boolean }) {
  const { t } = useTranslation("library", { keyPrefix: "eagleReport" });
  const { groups, failures } = useEagleSmartFolderReports(safe);
  const [seen, setSeen] = useState(seenReports);
  const [open, setOpen] = useState(false);
  const all = signatures(groups);
  const fresh = all.filter((signature) => !seen.has(signature));
  const unseen = fresh.length;
  // 提示关掉后，只有出现这次启动里没提示过的报告才再弹：按出现过的没看过的报告数，不按眼下的个数。
  const noticed = useRef(new Set<string>());
  for (const signature of fresh) noticed.current.add(signature);
  useEffect(() => {
    const listener = () => setSeen(seenReports());
    seenListeners.add(listener);
    return () => {
      seenListeners.delete(listener);
    };
  }, []);
  const show = () => {
    markSeen(groups);
    setOpen(true);
  };
  usePersistentToast(
    unseen > 0 ? { title: t("notice", { count: unseen }), action: { label: t("open"), onClick: show } } : null,
    {
      hidden: hidden || open,
      level: noticed.current.size,
      queue: NOTICE_ORDER.eagleSmartFolders,
    },
  );
  return (
    <>
      {failures.map(({ libraryId, error }) => (
        <ConversionFailure key={libraryId} error={error} />
      ))}
      <DialogShell
        open={open}
        onOpenChange={setOpen}
        purpose="info"
        closeLabel={t("close")}
        title={t("title")}
        className="eagle-report"
      >
        <EagleReportList groups={groups} safe={safe} />
      </DialogShell>
    </>
  );
}

/** 报告的列表：每个智能文件夹一行，下面逐条写 Eagle 的规则和为什么没照原样转换。 */
export function EagleReportList({ groups, safe }: { groups: readonly LibraryReports[]; safe: boolean }) {
  const { t } = useTranslation("library", { keyPrefix: "eagleReport" });
  const several = groups.length > 1;
  return groups.map(({ library, reports }) => (
    <section key={library.id} className="eagle-report-library" aria-label={several ? library.name : undefined}>
      {several && <h3 className="k-section-label">{library.name}</h3>}
      <ul className="k-list k-tray" aria-label={several ? undefined : t("title")}>
        {reports.map((report) => {
          // 规则在 Eagle 里的位置，从 1 数起；这个智能文件夹用到第二组时才写第几组。
          const grouped = report.issues.some((issue) => issue.group > 0);
          const position = (issue: EagleSmartFolderRuleIssue) =>
            grouped
              ? t("position", { group: issue.group + 1, rule: issue.rule + 1 })
              : t("rule", { rule: issue.rule + 1 });
          return (
            <li key={`${report.sourceId}/${report.externalId}`} className="k-list-row eagle-report-row">
              <span className="k-list-icon" aria-hidden="true">
                <FolderSearch size={16} trigger="none" strokeWidth={1.75} />
              </span>
              <div className="k-list-text">
                <div className="k-list-title k-parts">
                  <Name>{report.name}</Name>
                  {report.sourceDeleted && <span className="k-list-desc">{t("sourceDeleted")}</span>}
                </div>
                <ul className="eagle-report-rules">
                  {report.issues.map((issue) => (
                    <li key={`${issue.group}/${issue.rule}`}>
                      <span className="k-parts">
                        <span className="eagle-report-position">{position(issue)}</span>
                        <span>{describeEagleRule(issue.raw, { safe })}</span>
                      </span>
                      <p className="k-list-desc">{t(`reason.${issue.reason}`)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}

/** 设置 › 常规的入口：提示关掉或看过后，从这里再看。没有条件不全的智能文件夹时不出现。 */
export function EagleSmartFolderEntry(props: { safe: boolean; onOpen: () => void }) {
  if (!SMART_FOLDERS_VISIBLE) return null;
  return <Entry {...props} />;
}

function Entry({ safe, onOpen }: { safe: boolean; onOpen: () => void }) {
  const { t } = useTranslation("library", { keyPrefix: "eagleReport" });
  const count = useEagleSmartFolderReports(safe).groups.reduce((sum, entry) => sum + entry.reports.length, 0);
  if (count === 0) return null;
  return (
    <SettingsGroup label={t("entry")}>
      <SettingsRow
        icon={<FolderSearch size={16} trigger="none" strokeWidth={1.75} />}
        title={t("entry")}
        warn={<span role="status">{t("entryStatus", { count })}</span>}
      >
        <button type="button" className="k-btn is-sm" data-subpage-entry="eagleReport" onClick={onOpen}>
          <span className="k-label">{t("open")}</span>
        </button>
      </SettingsRow>
    </SettingsGroup>
  );
}

/** 设置 › 通用 里的同一份报告：占住右栏，左上角返回通用页。打开时就算看过，主窗口不再提示。 */
export function EagleSmartFolderReportPage({ safe, onBack }: { safe: boolean; onBack: () => void }) {
  const { t } = useTranslation("library", { keyPrefix: "eagleReport" });
  const { groups } = useEagleSmartFolderReports(safe);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 打开这一页时记一次；之后又迁入的报告另算没看过
  useEffect(() => markSeen(groups), []);
  return (
    <SettingsSubpage title={t("title")} back={t("backToGeneral")} onBack={onBack}>
      <EagleReportList groups={groups} safe={safe} />
    </SettingsSubpage>
  );
}
