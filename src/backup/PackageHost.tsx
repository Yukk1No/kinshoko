import { ShareImportDialog } from "../library/ShareImportDialog";
import { invalidateRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import { useToast } from "../ui/Toast";
import { BackupFileRestore, type RestoreSettings } from "./BackupFileRestore";
import { closePackage, useOpenedFiles, usePackageRequest } from "./kinshokoFile";
import { errorText } from "../ipc/commandError";

/**
 * 应用最外层：有 Kinshoko 文件要打开时，备份文件显示恢复对话框，图库文件（分享包）显示导入确认。
 * `restoreSettings` 是主窗口的设置提交模型，偏好设置排在之前的改动之后替换。
 */
export function PackageHost({ restoreSettings }: { restoreSettings: RestoreSettings }) {
  const opened = usePackageRequest();
  const toast = useToast();
  useOpenedFiles((error) => toast.error(errorText(error)));
  if (opened === null) return null;
  // 换了一份文件时从头开始。
  if (opened.kind === "library")
    return (
      <ShareImportDialog
        key={opened.path}
        path={opened.path}
        onClose={closePackage}
        onDone={(message, warning) => {
          closePackage();
          if (warning) toast.error(message, { description: warning });
          else toast.show({ title: message, tone: "success" });
          invalidateRegisteredLibraries();
        }}
      />
    );
  return (
    <BackupFileRestore
      key={opened.view.preview.packageId + opened.view.path}
      view={opened.view}
      onClose={closePackage}
      restoreSettings={restoreSettings}
    />
  );
}
