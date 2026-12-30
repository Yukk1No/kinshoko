import { commands } from "../bindings/commands";
import type { BackupPreview } from "../bindings/BackupPreview";
import type { BackupStatus } from "../bindings/BackupStatus";
import type { ModelChoice } from "../bindings/ModelChoice";
import type { ScopeSelection } from "../bindings/ScopeSelection";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { SnapshotList } from "../bindings/SnapshotList";
import {
  backupPreview,
  interfaceLanguageChoice,
  type InterfaceLanguageChoice,
  onBackupStatus,
  onSafeModeSetting,
  safeMode,
  shellSettings,
} from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { useBackendMirror } from "../ipc/useBackendMirror";

// 设置页的后端镜像（#147 S12-b 从 settings/、shell/、viewer/ 集中到这里）：组件与 hook 只用镜像。

export const SAFE_MODE_KEY = "safe-mode-setting";

export type SafeModeSetting = { on: boolean; generation: number };

/** 读取和重复确认沿用同值代次；设置推送还可能是范围变化，即使同值也要推进。 */
function safeSetting(on: boolean, committed = false): SafeModeSetting {
  const previous = safeModeMirror.snapshot(SAFE_MODE_KEY).value;
  const generation = previous?.generation ?? 0;
  return { on, generation: committed || (previous && previous.on !== on) ? generation + 1 : generation };
}

export const safeModeMirror = createBackendMirror<typeof SAFE_MODE_KEY, SafeModeSetting | null>({
  read: async () => safeSetting((await safeMode()) !== false),
  listen: (_invalidate, accept) => onSafeModeSetting((on) => accept(SAFE_MODE_KEY, safeSetting(on, true))),
});

/** 点击只作废在途读取，不把乐观开关交给设置页。首读未到时仍是未知。 */
export function beginSafeModeWrite() {
  const { value, refreshing } = safeModeMirror.snapshot(SAFE_MODE_KEY);
  if (refreshing) safeModeMirror.accept(SAFE_MODE_KEY, value);
  return value;
}

export function acceptSafeMode(on: boolean, committed = false) {
  safeModeMirror.accept(SAFE_MODE_KEY, safeSetting(on, committed));
}

export const BACKUP_STATUS_KEY = "local-backup-status";

/** 备份计划的唯一后端镜像。`backup-status` 推送带着完整状态，直接接受；写入成功后也由调用方交回同一份。 */
export const backupStatusMirror = createBackendMirror<typeof BACKUP_STATUS_KEY, BackupStatus>({
  read: () => commands.backup.backupStatus(),
  listen: (_invalidate, accept) => onBackupStatus((status) => accept(BACKUP_STATUS_KEY, status)),
});

const acceptBackupStatus = (status: BackupStatus) => backupStatusMirror.accept(BACKUP_STATUS_KEY, status);
const retryBackupStatus = () => backupStatusMirror.invalidate(BACKUP_STATUS_KEY);

export function useBackupStatus() {
  const snapshot = useBackendMirror(backupStatusMirror, BACKUP_STATUS_KEY);
  return {
    snapshot,
    status: snapshot.value,
    error: snapshot.error,
    accept: acceptBackupStatus,
    retry: retryBackupStatus,
  };
}

export type BackupPreviewAnswer = { preview: BackupPreview | null };
type BackupPreviewQuery = [ScopeSelection, string | null];

export const backupPreviewKey = (selection: ScopeSelection | null, target: string | null) =>
  JSON.stringify([selection, target]);
const readBackupPreviewKey = (key: string): BackupPreviewQuery => JSON.parse(key) as BackupPreviewQuery;

/** 备份容量估计镜像。查询键含范围与备份目录；备份进行中退订，结束后重新订阅就是全新的一代。 */
export const backupPreviewMirror = createBackendMirror<string, BackupPreviewAnswer>({
  read: async (key) => {
    const [selection] = readBackupPreviewKey(key);
    return { preview: await backupPreview(selection) };
  },
});

export const backupSnapshotsKey = (target: string, lastSnapshot: string | null) =>
  JSON.stringify([target, lastSnapshot]);

/**
 * 备份位置里的日期（新的在前，读不了的另列）。查询键含备份位置与最近一份快照，备份完成换了最近一份时重读。
 * 用来写出没备份上的图库还能恢复到哪天；备份位置不在时读取失败，界面只是不显示。
 */
export const backupSnapshotsMirror = createBackendMirror<string, SnapshotList>({
  read: () => commands.backup.backupSnapshots(),
});

export const TAGGING_MODELS_KEY = "tagging-models";

/** 打标模型与各硬件档的下载状态镜像。重读不丢掉上一份，界面在后台刷新时不用收起模型区。 */
export const taggingModelsMirror = createBackendMirror<typeof TAGGING_MODELS_KEY, ModelChoice>({
  read: () => commands.tagging.taggingModels(),
});

export const INTERFACE_LANGUAGE_CHOICE_KEY = "interface-language-choice";

/** 界面语言偏好的后端镜像（#778）：读取共享；写入成功后由写入方交回最新选择。 */
export const interfaceLanguageChoiceMirror = createBackendMirror<
  typeof INTERFACE_LANGUAGE_CHOICE_KEY,
  InterfaceLanguageChoice
>({
  read: () => interfaceLanguageChoice(),
});

export type ViewerBackground = "dark" | "mid" | "light" | "checker";

export const VIEWER_BACKGROUND_KEY = "viewer-background";

/** 查看器背景的本机设置镜像（#794）：读取共享；画师选背景时立即接受新值，写入失败也保留本机缓存语义。 */
export const viewerBackgroundMirror = createBackendMirror<typeof VIEWER_BACKGROUND_KEY, ViewerBackground>({
  read: () => shellSettings().then((view) => view.viewerBackground ?? "mid"),
});

export const CAPTURE_SHORTCUT_KEY = "capture-shortcut";

/** 截图快捷键；`accelerator` 为 null 表示未设置或注册失败。 */
export type CaptureShortcut = { accelerator: string | null };

/** 从应用壳设置里取截图快捷键。 */
export const captureShortcutOf = (view: Pick<ShellSettingsView, "shortcuts">): CaptureShortcut => {
  const binding = view.shortcuts.find((item) => item.action === "capture");
  return { accelerator: binding?.problem ? null : (binding?.accelerator ?? null) };
};

/** 截图快捷键镜像（#151）：截图侧栏空态写出当前的键。设置里改键、恢复备份后由应用壳设置交回新值。 */
export const captureShortcutMirror = createBackendMirror<typeof CAPTURE_SHORTCUT_KEY, CaptureShortcut>({
  read: () => shellSettings().then(captureShortcutOf),
});
