import { useState } from "react";
import { Archive, RotateCcw } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import type { Uncovered } from "../bindings/Uncovered";
import {
  backupSourceSnapshots,
  cancelBackupFileExport,
  errorText,
  exportBackupFile,
  pickBackupFile,
  pickFolder,
  registeredLibraries,
  restoreBackupSource,
} from "../ipc";
import { isErrorCode } from "../ipc/commandError";
import { formatBytes } from "../i18n/format";
import { chooseBackupFile } from "../backup/kinshokoFile";
import { DialogShell } from "../ui/DialogShell";
import { SettingsGroup, SettingsRow } from "../ui/SettingsList";
import { useToast } from "../ui/Toast";
import { uncoveredText, useBackupStatus } from "./Backup";
import { useSnapshotRestore } from "./SnapshotRestore";

/** 今天的日期，用在建议的文件名里，例如 2026-12-09。 */
function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 设置 › 备份 顶部（ADR 0019）：把图库连同参考组与偏好设置存成一个备份文件；从备份文件或备份文件夹恢复。
 * 两者都不依赖也不改动自动备份。
 */
export function BackupFileSettings() {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const [status] = useBackupStatus();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  /**
   * 有几个图库或有打不开的图库时先选：打不开的列出原因、不能勾，免得以为都存进去了。
   * `unavailable` 为空时全选就按“全部”存（连同只有截图的参考组）。
   */
  const [choosing, setChoosing] = useState<{
    usable: LibraryRegistration[];
    unavailable: LibraryRegistration[];
  } | null>(null);
  const [starting, setStarting] = useState(false);
  /** 上次存的文件里没包含的内容（读不懂的参考组、引用的图库不在本机）。 */
  const [leftOut, setLeftOut] = useState<Uncovered[]>([]);
  const fail = (e: unknown) => setError(errorText(e));
  const folder = useSnapshotRestore(fail);
  const progress = status?.packageExport ?? null;
  const exporting = progress !== null || starting;

  const save = async (libraries: string[] | null) => {
    setChoosing(null);
    const path = await pickBackupFile(true, t("fileName", { date: today() }));
    if (!path) return;
    setStarting(true);
    setError(null);
    setLeftOut([]);
    try {
      const report = await exportBackupFile(path, libraries);
      toast.show({ title: t("saved", { size: formatBytes(report.bytes) }), tone: "success" });
      setLeftOut(report.uncovered);
    } catch (e) {
      if (!isErrorCode(e, "fileExportCancelled")) fail(e);
    } finally {
      setStarting(false);
    }
  };

  const start = async () => {
    setError(null);
    try {
      const registered = await registeredLibraries();
      const usable = registered.filter((r) => !r.unavailable);
      const unavailable = registered.filter((r) => r.unavailable);
      // 打不开的图库存不进去：这时先让画师看到并按名单存，不按“全部”。
      if (usable.length > 1 || unavailable.length > 0) setChoosing({ usable, unavailable });
      else await save(null);
    } catch (e) {
      fail(e);
    }
  };

  const openFolder = async () => {
    setError(null);
    const source = await pickFolder();
    if (!source) return;
    await folder.open({
      list: () => backupSourceSnapshots(source),
      restore: (snapshotId, into) => restoreBackupSource(source, snapshotId, into),
    });
  };

  return (
    <section className="backup-file-settings" aria-label={t("label")}>
      <SettingsGroup label={t("group")}>
        <SettingsRow
          icon={<Archive size={16} strokeWidth={1.75} trigger="none" />}
          title={t("backup")}
          description={t("backupHint")}
          below={
            leftOut.length > 0 ? (
              <ul className="backup-uncovered" aria-label={t("leftOut")}>
                {leftOut.map((u, i) => (
                  <li key={i}>{uncoveredText(u)}</li>
                ))}
              </ul>
            ) : undefined
          }
          meta={
            // 总量算出来之前显示“正在准备…”，不闪“0 B / 0 B”。
            progress !== null && progress.totalBytes > 0 ? (
              <span role="status">
                {t("writing", { done: formatBytes(progress.doneBytes), total: formatBytes(progress.totalBytes) })}
              </span>
            ) : exporting ? (
              <span role="status">{t("preparing")}</span>
            ) : undefined
          }
        >
          {exporting ? (
            <button type="button" className="k-btn is-sm" onClick={() => void cancelBackupFileExport().catch(fail)}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          ) : (
            <button type="button" className="k-btn is-sm is-primary" onClick={() => void start()}>
              <span className="k-label">{t("saveAs")}</span>
            </button>
          )}
        </SettingsRow>
        <SettingsRow
          icon={<RotateCcw size={16} strokeWidth={1.75} trigger="none" />}
          title={t("restoreTitle")}
          description={t("restoreHint")}
          className="backup-restore"
          below={folder.view}
        >
          <button
            type="button"
            className="k-btn is-sm"
            disabled={folder.busy}
            onClick={() => void chooseBackupFile().catch(fail)}
          >
            <span className="k-label">{t("chooseFile")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-sm"
            disabled={folder.busy}
            onClick={() => void openFolder().catch(fail)}
          >
            <span className="k-label">{t("chooseFolder")}</span>
          </button>
        </SettingsRow>
      </SettingsGroup>
      {error !== null && (
        <p className="k-error-text is-boxed" role="alert">
          {error}
        </p>
      )}
      {choosing && (
        <LibraryChooser
          libraries={choosing.usable}
          unavailable={choosing.unavailable}
          onCancel={() => setChoosing(null)}
          onChoose={(ids) =>
            void save(choosing.unavailable.length === 0 && ids.length === choosing.usable.length ? null : ids)
          }
        />
      )}
    </section>
  );
}

/** 有几个图库时先选存哪些；参考组引用的图库一并带上。 */
function LibraryChooser({
  libraries,
  unavailable,
  onCancel,
  onChoose,
}: {
  libraries: LibraryRegistration[];
  unavailable: LibraryRegistration[];
  onCancel: () => void;
  onChoose: (ids: string[]) => void;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const [chosen, setChosen] = useState(() => new Set(libraries.map((r) => r.library.id)));
  return (
    <DialogShell
      open
      purpose="form"
      title={t("chooseLibraries")}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      footer={
        <>
          <span className="k-grow" />
          <button type="button" className="k-btn" onClick={onCancel}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-primary"
            disabled={chosen.size === 0}
            onClick={() => onChoose([...chosen])}
          >
            <span className="k-label">{t("next")}</span>
          </button>
        </>
      }
    >
      <fieldset className="backup-file-set">
        <legend className="sr-only">{t("chooseLibraries")}</legend>
        {libraries.map(({ library }) => (
          <label key={library.id} className="k-check">
            <input
              type="checkbox"
              checked={chosen.has(library.id)}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                setChosen((set) => {
                  const next = new Set(set);
                  if (on) next.add(library.id);
                  else next.delete(library.id);
                  return next;
                });
              }}
            />
            {library.name}
          </label>
        ))}
        {unavailable.map(({ library, unavailable: why }) => (
          <label key={library.id} className="k-check">
            <input type="checkbox" checked={false} disabled />
            {t("unavailable", { library: library.name, reason: errorText(why) })}
          </label>
        ))}
      </fieldset>
    </DialogShell>
  );
}
