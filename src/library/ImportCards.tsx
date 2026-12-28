// 导入栏右下角的询问卡：Eagle 库疑似换了位置、选中的路径里有图库备份。
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ArchiveRestore } from "lucide-react";
import { MapPinned } from "kubai-icons-react/line";
import type { EagleLocationChoice } from "../bindings/EagleLocationChoice";
import type { EagleRelocation } from "../bindings/EagleRelocation";
import type { RestoreReport } from "../bindings/RestoreReport";
import { i18n } from "../i18n/instance";
import { errorText } from "../ipc/commandError";
import { RestoreProgress } from "../backup/RestoreProgress";
import { addToList, waitingLines, waitingReason } from "../backup/addToList";
import {
  folderSnapshotSource,
  stampText,
  unreadableText,
  useSnapshotRestoreSession,
} from "../settings/SnapshotRestore";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";

function eaglePathLabel(path: string): string {
  const unc = /^\\\\\?\\UNC\\/i;
  if (unc.test(path)) return path.replace(unc, "\\\\");
  return path.replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
}

export function RelocationCard({
  relocation,
  busy,
  onConfirm,
}: {
  relocation: EagleRelocation;
  busy: boolean;
  onConfirm: (choice: EagleLocationChoice) => void;
}) {
  const { t } = useTranslation("importing");
  return (
    <section className="k-task" role="alert" aria-label={t("relocation.title")}>
      <div className="k-task-top">
        <MapPinned size={16} strokeWidth={1.75} trigger="none" className="k-task-icon" aria-hidden="true" />
        <b>{t("relocation.title")}</b>
      </div>
      <p className="k-task-sub">{t("relocation.overlap", { percent: relocation.overlapPercent })}</p>
      <p className="k-task-sub import-report-path">{t("relocation.to", { path: eaglePathLabel(relocation.to) })}</p>
      <p className="k-task-sub import-report-path">{t("relocation.from", { path: eaglePathLabel(relocation.from) })}</p>
      <div className="k-task-acts">
        <button
          type="button"
          className="k-btn is-sm"
          disabled={busy}
          onClick={() => onConfirm({ kind: "moved", sourceId: relocation.sourceId })}
        >
          <span className="k-label">{t("relocation.same")}</span>
        </button>
        <button type="button" className="k-btn is-sm" disabled={busy} onClick={() => onConfirm({ kind: "separate" })}>
          <span className="k-label">{t("relocation.separate")}</span>
        </button>
      </div>
    </section>
  );
}

/**
 * 选中的路径里认出的图库备份（备份文件夹，或手动压成 ZIP 的备份文件夹）：不当散图导入。
 * “恢复…”先列出其中的日期，只有一份时直接选位置恢复，有几份时换成日期让画师挑。
 */
export function BackupCards({ paths, onDone }: { paths: string[]; onDone: (path: string) => void }) {
  const { t } = useTranslation("importing");
  const toast = useToast();
  const pathsRef = useRef(paths);
  const failed = (error: unknown) => toast.error(t("failed.restore", { error: errorText(error) }));
  const finish = (path: string, report: RestoreReport) => {
    onDone(path);
    const { unregistered } = report;
    // 没加入列表的留在侧栏里（`WaitingLibraries`），提示收走了也还在。
    if (unregistered !== null) {
      toast.show({
        title: t("backup.waiting"),
        description: waitingLines(unregistered.libraries, waitingReason(unregistered.libraries)),
        tone: "alert",
        action: { label: i18n.t("backup:file.addToList"), onClick: () => void addToList(unregistered, toast) },
      });
      return;
    }
    const libraries = report.libraries.map((l) => l.library.name).join(i18n.t("backup:separator"));
    toast.show({ title: t("backup.restored", { libraries }), tone: "success" });
  };
  const session = useSnapshotRestoreSession<string>({
    onError: failed,
    isValid: (source) => source === null || pathsRef.current.includes(source.key),
    onEmpty: () => toast.error(t("failed.restore", { error: i18n.t("backup:restore.empty") })),
    onRestored: (restored, source) => finish(source.key, restored),
  });

  useLayoutEffect(() => {
    pathsRef.current = paths;
    if (session.sourceKey !== null && !paths.includes(session.sourceKey)) session.close();
  }, [paths, session.sourceKey, session.close]);

  const dismiss = (path: string) => {
    session.close(path);
    onDone(path);
  };

  return paths.map((path) => {
    const choices = session.listed?.source.key === path ? session.listed.list : undefined;
    const restoringThis = session.restoringKey === path;
    const locked = session.busy || session.pendingKey === path;
    return (
      <section key={path} className="k-task" role="alert" aria-label={t("backup.title")}>
        <div className="k-task-top">
          <ArchiveRestore size={16} className="k-task-icon" aria-hidden="true" />
          <b>{t("backup.title")}</b>
        </div>
        <p className="k-task-sub import-report-path">{path}</p>
        {choices?.unreadable.map((u) => (
          <p key={u.id} className="k-task-sub is-danger">
            {unreadableText(u)}
          </p>
        ))}
        <div className="k-task-acts">
          {restoringThis ? (
            <RestoreProgress busyText={t("backup.busy")} onError={failed} />
          ) : choices === undefined ? (
            <Tip label={t("backup.hint")} side="top">
              <button
                type="button"
                className="k-btn is-sm"
                disabled={locked}
                onClick={() => void session.open(folderSnapshotSource(path))}
              >
                <span className="k-label">{t("backup.restore")}</span>
              </button>
            </Tip>
          ) : (
            choices.snapshots.map((snapshot) => {
              const at = stampText(snapshot.createdAt);
              return (
                <Tip key={snapshot.id} label={i18n.t("backup:restore.snapshotLabel", { at })} side="top">
                  <button
                    type="button"
                    className="k-btn is-sm"
                    disabled={locked}
                    onClick={() => void session.restore(snapshot.id)}
                  >
                    <span className="k-label">{at}</span>
                  </button>
                </Tip>
              );
            })
          )}
          <button
            type="button"
            className="k-btn is-sm is-quiet import-backup-dismiss"
            disabled={restoringThis}
            onClick={() => dismiss(path)}
          >
            <span className="k-label">{t("backup.dismiss")}</span>
          </button>
        </div>
      </section>
    );
  });
}
