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
import { NoticeCard, NoticeLine, type NoticeAction } from "../ui/NoticeCard";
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
    <NoticeCard
      role="alert"
      label={t("relocation.title")}
      icon={<MapPinned size={16} strokeWidth={1.75} trigger="none" />}
      title={t("relocation.title")}
      actions={[
        {
          label: t("relocation.same"),
          disabled: busy,
          onClick: () => onConfirm({ kind: "moved", sourceId: relocation.sourceId }),
        },
        { label: t("relocation.separate"), disabled: busy, onClick: () => onConfirm({ kind: "separate" }) },
      ]}
    >
      <NoticeLine>{t("relocation.overlap", { percent: relocation.overlapPercent })}</NoticeLine>
      <NoticeLine>
        <span className="import-report-path">{t("relocation.to", { path: eaglePathLabel(relocation.to) })}</span>
      </NoticeLine>
      <NoticeLine>
        <span className="import-report-path">{t("relocation.from", { path: eaglePathLabel(relocation.from) })}</span>
      </NoticeLine>
    </NoticeCard>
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
    // 正在恢复时这几个日期收起，进度与取消写在正文里。
    const restore: NoticeAction[] = restoringThis
      ? []
      : choices === undefined
        ? [
            {
              label: t("backup.restore"),
              hint: t("backup.hint"),
              disabled: locked,
              onClick: () => void session.open(folderSnapshotSource(path)),
            },
          ]
        : choices.snapshots.map((snapshot) => {
            const at = stampText(snapshot.createdAt);
            return {
              label: at,
              hint: i18n.t("backup:restore.snapshotLabel", { at }),
              disabled: locked,
              onClick: () => void session.restore(snapshot.id),
            };
          });
    return (
      <NoticeCard
        key={path}
        role="alert"
        label={t("backup.title")}
        icon={<ArchiveRestore size={16} />}
        title={t("backup.title")}
        actions={[
          { kind: "quiet", label: t("backup.dismiss"), disabled: restoringThis, onClick: () => dismiss(path) },
          ...restore,
        ]}
      >
        <NoticeLine>
          <span className="import-report-path">{path}</span>
        </NoticeLine>
        {choices?.unreadable.map((u) => (
          <NoticeLine key={u.id} tone="danger">
            {unreadableText(u)}
          </NoticeLine>
        ))}
        {restoringThis && (
          <NoticeLine>
            <RestoreProgress busyText={t("backup.busy")} onError={failed} />
          </NoticeLine>
        )}
      </NoticeCard>
    );
  });
}
