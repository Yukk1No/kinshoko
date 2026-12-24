// 导入栏右下角的询问卡：Eagle 库疑似换了位置、选中的路径里有图库备份。
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArchiveRestore } from "lucide-react";
import { MapPinned } from "kubai-icons-react/line";
import type { EagleLocationChoice } from "../bindings/EagleLocationChoice";
import type { EagleRelocation } from "../bindings/EagleRelocation";
import { i18n } from "../i18n/instance";
import type { SnapshotList } from "../bindings/SnapshotList";
import { backupSourceSnapshots, pickFolder, restoreBackupSource } from "../ipc";
import { errorText, isErrorCode } from "../ipc/commandError";
import { RestoreProgress } from "../backup/RestoreProgress";
import { onlySnapshot, stampText, unreadableText } from "../settings/SnapshotRestore";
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
  const [restoring, setRestoring] = useState<string | null>(null);
  // 列日期、选位置、恢复期间只接受一次点击：连点不会弹出两次位置选择。
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [dates, setDates] = useState<ReadonlyMap<string, SnapshotList>>(() => new Map());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const failed = (error: unknown) => {
    if (alive.current) toast.error(t("failed.restore", { error: errorText(error) }));
  };
  const once = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await work();
    } finally {
      busy.current = false;
      if (alive.current) setPending(false);
    }
  };
  const restore = async (path: string, snapshotId: string) => {
    const into = await pickFolder();
    if (!into || !alive.current) return;
    setRestoring(path);
    try {
      const restored = await restoreBackupSource(path, snapshotId, into);
      if (!alive.current) return;
      onDone(path);
      const libraries = restored.libraries.map((l) => l.library.name).join(i18n.t("backup:separator"));
      toast.show({ title: t("backup.restored", { libraries }), tone: "success" });
    } catch (error) {
      // 画师自己取消的：写下的已撤回，卡片留着可以再恢复。
      if (!isErrorCode(error, "restoreCancelled")) failed(error);
    } finally {
      if (alive.current) setRestoring(null);
    }
  };
  const choose = async (path: string) => {
    let listed: SnapshotList;
    try {
      listed = await backupSourceSnapshots(path);
    } catch (error) {
      failed(error);
      return;
    }
    if (!alive.current) return;
    const only = onlySnapshot(listed);
    if (only !== null) await restore(path, only.id);
    else if (listed.snapshots.length + listed.unreadable.length === 0)
      toast.error(t("failed.restore", { error: i18n.t("backup:restore.empty") }));
    else setDates((shown) => new Map(shown).set(path, listed));
  };
  return paths.map((path) => {
    const choices = dates.get(path);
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
          {restoring === path ? (
            <RestoreProgress busyText={t("backup.busy")} onError={failed} />
          ) : choices === undefined ? (
            <Tip label={t("backup.hint")} side="top">
              <button
                type="button"
                className="k-btn is-sm"
                disabled={pending}
                onClick={() => void once(() => choose(path))}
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
                    disabled={pending}
                    onClick={() => void once(() => restore(path, snapshot.id))}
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
            disabled={restoring === path}
            onClick={() => onDone(path)}
          >
            <span className="k-label">{t("backup.dismiss")}</span>
          </button>
        </div>
      </section>
    );
  });
}
