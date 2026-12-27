import { commands } from "../bindings/commands";
import type { RuntimeCapabilities } from "../bindings/RuntimeCapabilities";
import type { RuntimeStatus } from "../bindings/RuntimeStatus";
import { onBackendEvent, type Unlisten as UnlistenFn } from "./stateEvents";
import type { BackupPreview } from "../bindings/BackupPreview";
import type { BackupStatus } from "../bindings/BackupStatus";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { ScopeSelection } from "../bindings/ScopeSelection";
import type { SnapshotList } from "../bindings/SnapshotList";
import type { OpenedPackage } from "../bindings/OpenedPackage";
import type { PackageExportReport } from "../bindings/PackageExportReport";
import type { RestoreSelection } from "../bindings/RestoreSelection";
import type { NameRequest } from "../bindings/NameRequest";
import type { PlannedName } from "../bindings/PlannedName";
import type { ModelChoice } from "../bindings/ModelChoice";
import type { Device } from "../bindings/Device";
import type { SettingChange } from "../bindings/SettingChange";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { ShortcutAction } from "../bindings/ShortcutAction";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import type { UpdateProgress } from "../bindings/UpdateProgress";
import type { UpdateChannel } from "../bindings/UpdateChannel";
import type { UnregisteredRestore } from "../bindings/UnregisteredRestore";
import type { UpdateStatus } from "../bindings/UpdateStatus";
import { testPick } from "./plugins";

/** 自动标签的当前状态，所有资料库合计（#414），连同这一轮的进度与最近一次结果（#175）。 */
export function taggingStatus(): Promise<TaggingSnapshot> {
  return commands.tagging.taggingStatus();
}

/** 画师确认后下载打标模型（可续传）。 */
export async function taggingDownload(): Promise<void> {
  await commands.tagging.taggingDownload();
}

/** 取消下载打标模型：回到需要下载，已下的部分保留以便下次续传。 */
export async function taggingCancelDownload(): Promise<void> {
  await commands.tagging.taggingCancelDownload();
}

/** 暂停打标：结束打标子进程，归还显存；下载中则停下下载，继续时续传。 */
export async function taggingPause(): Promise<void> {
  await commands.tagging.taggingPause();
}

export async function taggingResume(): Promise<void> {
  await commands.tagging.taggingResume();
}

/** 重试没有完成自动标签的图（#475）：各库无法读取与出错的图各再打一次。 */
export async function taggingRetryFailed(): Promise<void> {
  await commands.tagging.taggingRetryFailed();
}

/** 设置中的打标模型名称、各硬件档的需求与是否已下载，以及画师选的硬件档。 */
export function taggingModels(): Promise<ModelChoice> {
  return commands.tagging.taggingModels();
}

/** 换用硬件档（`null` 为自动），保存在本设备。 */
export function taggingSetDevice(device: Device | null): Promise<ModelChoice> {
  return commands.tagging.taggingSetDevice({ device });
}

/** 选择要导入的模型包（zip）；取消时为 null。 */
export function pickModelPackage(): Promise<string | null> {
  const t = testPick<string | null>();
  return t ? Promise.resolve(t.value) : commands.tagging.taggingPickPackage();
}

/** 从文件导入模型包并校验；校验不过时 reject 中文原因。 */
export function importModelPackage(path: string): Promise<ModelChoice> {
  return commands.tagging.taggingImportPackage({ path });
}

export function onTaggingStatus(handler: (status: TaggingSnapshot) => void): Promise<UnlistenFn> {
  return onBackendEvent<TaggingSnapshot>("tagging-status", handler);
}

/** 应用壳设置：开机自启与全局快捷键。 */
export function shellSettings(): Promise<ShellSettingsView> {
  return commands.app.shellSettings();
}

/**
 * 改一项程序设置（#527），返回改后的整份设置；失败时 reject 原因，原来的设置不变。
 * 哪些设置走这里见 `SettingChange`；开机自启先改系统，增强钉图边缘改后已钉着的钉图立即重画。
 */
export function changeSetting(change: SettingChange): Promise<ShellSettingsView> {
  return commands.app.changeSetting({ change });
}

/** 更换全局快捷键，立即生效；`null` 表示清除。失败时 reject 中文原因，原来的键不变。 */
export function rebindShortcut(action: ShortcutAction, accelerator: string | null): Promise<ShellSettingsView> {
  return commands.app.rebindShortcut({ action, accelerator });
}

/** 设置里录新快捷键期间暂停或恢复全部全局快捷键，让已绑定的键被录下而不是执行原来的动作。 */
export function setShortcutsPaused(paused: boolean): Promise<ShellSettingsView> {
  return commands.app.setShortcutsPaused({ paused });
}

/** 开关运行日志（只写本机），立即生效。 */
export function setRunLog(on: boolean): Promise<ShellSettingsView> {
  return commands.app.setRunLog({ on });
}

/** 本机的界面缩放档位（百分比，#173）。只存本机，不进程序设置备份。 */
export function uiScale(): Promise<number> {
  return commands.app.uiScale();
}

/** 换一档界面缩放，主窗口立即缩放；返回保存后的档位。 */
export function setUiScale(percent: number): Promise<number> {
  return commands.app.setUiScale({ percent });
}

/** 系统的双击间隔（毫秒）与以第一下为中心的判定矩形（物理像素，#179）。 */
export type DoubleClickSettings = { intervalMs: number; width: number; height: number };

/** 读系统的双击设置；读不到（或不是 Windows）时为 null。 */
export function doubleClick(): Promise<DoubleClickSettings | null> {
  return commands.app.doubleClick();
}

// ---------- 诊断与更新（#70） ----------

/** 诊断日志全文：硬件、系统、WebView2 与显示器色彩状态，不含文件名、路径与图片。 */
export function diagnosticsReport(runtime?: RuntimeCapabilities): Promise<string> {
  return commands.diagnostics.diagnosticsReport({ runtime });
}

/** 把诊断信息连同最近几天的运行日志存成 zip；画师取消时为 false。 */
export function exportDiagnostics(runtime?: RuntimeCapabilities, pinSession?: number): Promise<boolean> {
  return commands.diagnostics.exportDiagnostics({ runtime, pinSession });
}

export function pinDiagnostics(action: "read" | "start" | "stop" | "discard"): Promise<number> {
  return commands.diagnostics.pinDiagnostics({ action });
}

/** 当前窗口实际渲染能力的解释；不根据 Runtime 版本猜测。 */
export function runtimeStatus(runtime: RuntimeCapabilities): Promise<RuntimeStatus> {
  return commands.diagnostics.runtimeStatus({ runtime });
}

/** 只打开固定的微软 WebView2 下载页，不下载或安装运行时。 */
export async function openRuntimeUpdate(): Promise<void> {
  await commands.diagnostics.openRuntimeUpdate();
}

/** 删掉已记录的运行日志。 */
export async function clearRunLog(): Promise<void> {
  await commands.app.clearRunLog();
}

/** 上次检查更新的结果。 */
export function updateStatus(): Promise<UpdateStatus> {
  return commands.updater.updateStatus();
}

// ---------- 本地备份与恢复（#69） ----------

/** 备份计划（目标、范围、上次结果）与正在进行的备份。 */
export function backupStatus(): Promise<BackupStatus> {
  return commands.backup.backupStatus();
}

/** 选择备份目标目录；`null` 为清除。 */
export function setBackupTarget(target: string | null): Promise<BackupStatus> {
  return commands.backup.setBackupTarget({ target });
}

export function setBackupSelection(selection: ScopeSelection): Promise<BackupStatus> {
  return commands.backup.setBackupSelection({ selection });
}

/** 执行前的范围、未覆盖内容与容量。 */
export function backupPreview(selection: ScopeSelection): Promise<BackupPreview> {
  return commands.backup.backupPreview({ selection });
}

/** 马上备份一次；进度与结果经 `onBackupStatus` 推送。 */
export async function startBackup(): Promise<void> {
  await commands.backup.startBackup();
}

/** 备份位置里的日期，新的在前；读不了的日期另列。 */
export function backupSnapshots(): Promise<SnapshotList> {
  return commands.backup.backupSnapshots();
}

/** 从快照恢复出独立的资料库（放在 `into` 下）与参考组，返回自动运行的往返检查结果。 */
export function restoreBackup(snapshotId: string, into: string): Promise<RestoreReport> {
  return commands.backup.restoreBackup({ snapshotId, into });
}

/** 导入时认出的备份（备份文件夹，或手动压成 ZIP 的备份文件夹）里的日期，新的在前；读不了的日期另列。 */
export function backupSourceSnapshots(source: string): Promise<SnapshotList> {
  return commands.backup.backupSourceSnapshots({ source });
}

/** 把导入时认出的备份里的快照 `snapshotId` 恢复成新资料库（放在 `into` 下），不用先设为备份目标。 */
export function restoreBackupSource(source: string, snapshotId: string, into: string): Promise<RestoreReport> {
  return commands.backup.restoreBackupSource({ source, snapshotId, into });
}

/** 选备份文件：`save` 时是“存为”，`fileName` 是建议的文件名。 */
export function pickBackupFile(save: boolean, fileName?: string): Promise<string | null> {
  const t = testPick<string | null>();
  return t ? Promise.resolve(t.value) : commands.backup.pickBackupFile({ save, fileName: fileName ?? null });
}

/** 把图库（`null` 为全部）连同关联参考组与偏好设置存成备份文件；进度经备份状态推送。 */
export function exportBackupFile(path: string, libraries: string[] | null): Promise<PackageExportReport> {
  return commands.backup.exportBackupFile({ path, libraries });
}

export async function cancelBackupFileExport(): Promise<void> {
  await commands.backup.cancelBackupFileExport();
}

/** 取消正在进行的恢复；恢复命令随后以 `restoreCancelled` 结束，写下的内容已撤回。 */
export async function cancelRestore(): Promise<void> {
  await commands.backup.cancelRestore();
}

/** 把恢复好、还没登记的图库重新登记，返回仍没登记上的；不读备份，不会重新解包。 */
export function retryRestoreRegistration(restoreId: string, libraryIds: string[]): Promise<UnregisteredRestore | null> {
  return commands.backup.retryRestoreRegistration({ restoreId, libraryIds });
}

/** 把一个恢复好、还没登记的图库从列表移除；恢复出的文件夹不删。 */
export async function forgetRestoreRegistration(restoreId: string, libraryId: string): Promise<void> {
  await commands.backup.forgetRestoreRegistration({ restoreId, libraryId });
}

/** 打开 Kinshoko 文件：按根清单分成备份文件（包里有什么、本机已有的副本、偏好设置默认勾不勾）与图库文件。 */
export function openPackage(path: string): Promise<OpenedPackage> {
  return commands.backup.openPackage({ path });
}

/** 取走在资源管理器里双击、还没打开的 Kinshoko 文件路径（#1143）。 */
export function takeOpenedFiles(): Promise<string[]> {
  return commands.backup.takeOpenedFiles();
}

/** 又有双击的 Kinshoko 文件排进来了：用 `takeOpenedFiles` 取。 */
export function onOpenFilesRequested(handler: () => void): Promise<UnlistenFn> {
  return onBackendEvent("open-files", () => handler());
}

/** 恢复出的图库将叫什么（按恢复顺序）：与真正恢复同一套规则；画师改的名字重名时 `taken`。 */
export function planRestoreNames(into: string | null, libraries: NameRequest[]): Promise<PlannedName[]> {
  return commands.backup.planRestoreNames({ into, libraries });
}

/** 把备份文件里勾选的图库与参考组恢复成独立副本，图库放在 `into` 下。 */
export function restoreBackupFile(
  path: string,
  packageId: string,
  selection: RestoreSelection,
  into: string,
): Promise<RestoreReport> {
  return commands.backup.restoreBackupFile({ path, packageId, selection, into });
}

export function onBackupStatus(handler: (status: BackupStatus) => void): Promise<UnlistenFn> {
  return onBackendEvent<BackupStatus>("backup-status", handler);
}

/** 向 GitHub Releases 检查新版本。 */
export function checkUpdate(): Promise<UpdateStatus> {
  return commands.updater.checkUpdate();
}

/** 换更新通道（#204）：保存选择，作废上一次检查的结果；随后按新通道重新检查。 */
export function setUpdateChannel(channel: UpdateChannel): Promise<ShellSettingsView> {
  return commands.updater.setUpdateChannel({ channel });
}

/** 下载并安装画师确认的 `version`；此刻查到的已不是它时后端拒绝。成功时 Kinshoko 退出、装好后重新启动。 */
export async function installUpdate(version: string): Promise<void> {
  await commands.updater.installUpdate({ version });
}

export function onUpdateProgress(handler: (progress: UpdateProgress) => void): Promise<UnlistenFn> {
  return onBackendEvent<UpdateProgress>("update-progress", handler);
}

/** 当前界面语言（#354）。 */
export function interfaceLanguage(): Promise<string> {
  return commands.app.interfaceLanguage();
}

/** 设置里「界面语言」可选的值（#358）：跟随系统或某种界面语言。 */
export type InterfaceLanguageChoice = "system" | "zh-CN" | "en";

/** 设置里选的界面语言。 */
export function interfaceLanguageChoice(): Promise<InterfaceLanguageChoice> {
  return commands.app.interfaceLanguageChoice() as Promise<InterfaceLanguageChoice>;
}

/** 改选界面语言并保存，回实际采用的界面语言；各窗口随即收到 `onInterfaceLanguage`。 */
export function setInterfaceLanguage(choice: InterfaceLanguageChoice): Promise<string> {
  return commands.app.setInterfaceLanguage({ lang: choice });
}

/** 界面语言改了。 */
export function onInterfaceLanguage(handler: (lang: string) => void): Promise<UnlistenFn> {
  return onBackendEvent<string>("interface-language", handler);
}
