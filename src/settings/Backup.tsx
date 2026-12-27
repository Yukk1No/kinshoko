import { useCallback, useEffect, useRef, useState } from "react";
import type { BackupPreview } from "../bindings/BackupPreview";
import { NOTICE_ORDER, useToast } from "../ui/Toast";
import type { BackupStatus } from "../bindings/BackupStatus";
import type { ScopeSelection } from "../bindings/ScopeSelection";
import type { StoredReason } from "../bindings/StoredReason";
import type { Uncovered } from "../bindings/Uncovered";
import { pickFolder, setBackupSelection, setBackupTarget, startBackup, errorText } from "../ipc";
import { Archive, CircleCheck, HardDrive, Library } from "kubai-icons-react/line";
import { RetryNotice } from "../ui/RetryNotice";
import { PathText } from "../ui/PathText";
import { SettingsGroup, SettingsRow, StatusPill } from "../ui/SettingsList";
import { CheckItem, CheckList } from "../ui/Checkbox";
import { WarnIcon } from "../ui/WarnIcon";
import { Select } from "../ui/Select";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/instance";
import { formatBytes } from "../i18n/format";
import { isErrorCode, storedReasonText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import {
  backupPreviewKey as previewKey,
  backupPreviewMirror,
  backupSnapshotsKey,
  backupSnapshotsMirror,
  useBackupStatus,
} from "../state/settings";
import { missedLibraries } from "./restorePoints";
import { stampText, useSnapshotRestore } from "./SnapshotRestore";

export function uncoveredText(u: Uncovered): string {
  if (u.kind === "unreadableGroup")
    return i18n.t("backup:uncovered.unreadable", { group: u.group.name, problem: storedReasonText(u.problem) });
  return u.libraryName === null
    ? i18n.t("backup:uncovered.libraryClosed", { group: u.group.name })
    : i18n.t("backup:uncovered.libraryLeftOut", { group: u.group.name, library: u.libraryName });
}

/**
 * 跳过原因是“找不到图库”：硬盘没接上时备份读到的是 `notALibrary`（数据库文件不在），
 * 打开图库时的 `libraryUnavailable` 也算。
 */
const notFound = (reason: StoredReason) =>
  isErrorCode(reason, "notALibrary") || isErrorCode(reason, "libraryUnavailable");

type PreviewResult = {
  value: BackupPreview;
  kind: ScopeSelection["kind"];
  target: string | null;
};

type ErrorNotice = {
  source: "libraries" | "other";
  text: string;
};

/**
 * 设置 › 备份 › 自动备份（ADR 0019）：没选备份位置时只有一行“开启”；开启后是备份位置、范围（全部或按库缩小，
 * 执行前列出带上的参考组、没覆盖的内容与容量）、上次结果、马上备份，以及从备份位置里的日期恢复。
 */
export function BackupSettings() {
  const { t } = useTranslation("backup");
  const { snapshot, status, error: readError, accept, retry } = useBackupStatus();
  const [readFailure, setReadFailure] = useState<string | null>(null);
  useMirrorErrorReport(readError, (e) => setReadFailure(errorText(e)));
  const [error, setError] = useState<ErrorNotice | null>(null);
  const [pendingSelection, setPendingSelection] = useState<ScopeSelection | null>(null);
  const fail = useCallback((e: unknown) => setError({ source: "other", text: errorText(e) }), []);
  const reportLibrariesError = useCallback((e: unknown) => setError({ source: "libraries", text: errorText(e) }), []);
  const nextSelection = useRef<ScopeSelection | null>(null);
  const selectionSave = useRef<Promise<boolean> | null>(null);

  const unavailable =
    status?.plan.target === null && isErrorCode(status.plan.lastFailure?.reason, "backupIo")
      ? status.plan.lastFailure?.reason
      : null;
  const selection = pendingSelection ?? status?.plan.selection ?? null;
  const target = status?.plan.target ?? null;
  const registrations = useRegisteredLibraries(status === null || target !== null);
  const libraries = registrations.value ?? [];
  const librariesReady = registrations.value !== null && registrations.error === null;
  useMirrorErrorReport(target !== null ? registrations.error : null, reportLibrariesError);
  useEffect(() => {
    if (target !== null && registrations.error !== null) return;
    setError((current) => (current?.source === "libraries" ? null : current));
  }, [target, registrations.error]);
  const history = useSnapshotRestore({ target }, fail);
  const isRunning = status?.running != null;
  const queryKey = previewKey(selection, target);
  const preview = useBackendMirror(
    backupPreviewMirror,
    queryKey,
    target !== null && selection !== null && !isRunning && !unavailable,
  );
  const snapshots = useBackendMirror(
    backupSnapshotsMirror,
    backupSnapshotsKey(target ?? "", status?.plan.lastSnapshot ?? null),
    target !== null && status?.plan.lastSnapshot != null,
  );
  /** 上次备份的那份读不了：它跳过了哪些图库不知道，更早那份跳过的不能算在它头上。 */
  const lastUnreadable = snapshots.value?.unreadable.some((u) => u.id === status?.plan.lastSnapshot) ?? false;
  const missed = snapshots.value === null || lastUnreadable ? [] : missedLibraries(snapshots.value.snapshots);
  /** 读不到备份位置里的快照时，不知道哪些图库跳过了，不显示“已备份”。 */
  const coverageUnknown = snapshots.error !== null || lastUnreadable;
  useMirrorErrorReport(snapshots.error, fail);
  /** 上一份已接受的估计，只用于新估计未回时按弱化样式留住布局；乱序交付由镜像处理。 */
  const [previewCache, setPreviewCache] = useState<PreviewResult | null>(null);
  useEffect(() => {
    if (preview.value === null || selection === null) return;
    setPreviewCache(preview.value.preview ? { value: preview.value.preview, kind: selection.kind, target } : null);
  }, [preview.value, selection, target]);
  useEffect(() => {
    if (isRunning) setPreviewCache(null);
  }, [isRunning]);
  useEffect(() => {
    if (preview.error === null) return;
    setPreviewCache(null);
    fail(preview.error);
  }, [preview.error, fail]);

  const cached = previewCache;
  const missingPreview = preview.value !== null && preview.value.preview === null;
  const sameContext =
    !isRunning &&
    preview.error === null &&
    !missingPreview &&
    cached !== null &&
    cached.kind === selection?.kind &&
    cached.target === target;
  const currentPreview = !isRunning && preview.error === null ? (preview.value?.preview ?? null) : null;
  const layoutPreview = currentPreview ?? (sameContext && selection?.kind === "libraries" ? cached.value : null);

  const apply = useCallback(
    async (change: Promise<BackupStatus>) => {
      try {
        accept(await change);
        setError(null);
      } catch (e) {
        fail(e);
      }
    },
    [accept, fail],
  );

  const choose = async () => {
    const dir = await pickFolder();
    if (dir) await apply(setBackupTarget(dir));
  };
  const readNotice = readError !== null && readFailure !== null && (
    <RetryNotice
      variant="inline"
      reason={readFailure}
      label={i18n.t("settings:retry")}
      busy={snapshot.refreshing}
      onRetry={retry}
    />
  );
  const errorView = error !== null && (
    <p className="k-error-text is-boxed" role="alert">
      {error.text}
    </p>
  );
  if (status === null && readError === null) return null;
  if (status === null || unavailable)
    return (
      <section className="backup-settings" aria-label={t("label")}>
        <SettingsGroup label={t("group")} showLabel>
          <SettingsRow
            title={t("group")}
            label={t("group")}
            warn={unavailable && <p role="alert">{errorText(unavailable)}</p>}
            below={readNotice}
          >
            {unavailable && (
              <button type="button" className="k-btn is-sm" onClick={() => void apply(setBackupTarget(null))}>
                <span className="k-label">{i18n.t("tagGroups:create.submit")}</span>
              </button>
            )}
          </SettingsRow>
        </SettingsGroup>
        {errorView}
      </section>
    );
  const { plan, running } = status;
  if (plan.target === null)
    return (
      <section className="backup-settings" aria-label={t("label")}>
        <SettingsGroup label={t("group")} showLabel>
          <SettingsRow
            icon={<HardDrive size={16} strokeWidth={1.75} trigger="none" />}
            title={t("group")}
            meta={t("off")}
            hint={t("targetHint")}
            label={t("group")}
          >
            <button type="button" className="k-btn is-sm" onClick={() => void choose().catch(fail)}>
              <span className="k-label">{t("turnOn")}</span>
            </button>
          </SettingsRow>
        </SettingsGroup>
        {readNotice}
        {errorView}
      </section>
    );

  const select = (next: ScopeSelection) => {
    nextSelection.current = next;
    setPendingSelection(next);
    if (selectionSave.current) return;
    const save = async () => {
      let success = false;
      while (nextSelection.current) {
        const selection = nextSelection.current;
        nextSelection.current = null;
        try {
          const saved = await setBackupSelection(selection);
          accept(saved);
          setError(null);
          success = true;
          if (JSON.stringify(nextSelection.current) === JSON.stringify(selection)) nextSelection.current = null;
        } catch (e) {
          fail(e);
          success = false;
        }
      }
      setPendingSelection(null);
      return success;
    };
    selectionSave.current = save().finally(() => {
      selectionSave.current = null;
    });
  };
  const start = async () => {
    while (selectionSave.current) {
      if (!(await selectionSave.current)) return;
    }
    await startBackup();
  };
  const narrowed = selection?.kind === "libraries" ? selection : null;
  const toggleLibrary = (id: string, on: boolean) => {
    const ids = narrowed?.ids ?? [];
    select({
      kind: "libraries",
      ids: on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id),
      includeLinked: narrowed?.includeLinked ?? true,
    });
  };

  return (
    <section className="backup-settings" aria-label={t("label")}>
      <SettingsGroup label={t("group")} showLabel>
        <SettingsRow
          icon={<HardDrive size={16} strokeWidth={1.75} trigger="none" />}
          title={t("target")}
          meta={<PathText path={plan.target} />}
          hint={t("targetHint")}
          label={t("target")}
        >
          <button type="button" className="k-btn is-sm" onClick={() => void choose().catch(fail)}>
            <span className="k-label">{t("change")}</span>
          </button>
        </SettingsRow>
        <SettingsRow
          icon={<Archive size={16} strokeWidth={1.75} trigger="none" />}
          title={t("last")}
          hint={t("lastHint")}
          className="backup-restore"
          below={history.view}
          meta={
            running !== null ? (
              <span role="status">{t("running", { done: running.done, total: running.total })}</span>
            ) : plan.lastSuccess !== null ? (
              stampText(plan.lastSuccess)
            ) : (
              t("never")
            )
          }
          warn={
            (plan.lastFailure !== null || missed.length > 0) && (
              <>
                {plan.lastFailure !== null && (
                  <span role="alert">
                    {t("failed", {
                      at: stampText(plan.lastFailure.at),
                      reason: storedReasonText(plan.lastFailure.reason),
                    })}
                  </span>
                )}
                {missed.map(({ library, at, reason }) => (
                  <span key={library.id} className="backup-missed">
                    {t(at === null ? "missedNever" : "missed", {
                      library: library.name,
                      at: at === null ? undefined : stampText(at),
                      why: t(notFound(reason) ? "missedUnplugged" : "missedUnreadable"),
                    })}
                  </span>
                ))}
              </>
            )
          }
        >
          {plan.lastFailure === null &&
            missed.length === 0 &&
            !coverageUnknown &&
            plan.lastSuccess !== null &&
            running === null && (
              <StatusPill tone="ok" icon={<CircleCheck size={12} strokeWidth={2} trigger="none" aria-hidden="true" />}>
                {t("done")}
              </StatusPill>
            )}
          <button
            type="button"
            className="k-btn is-sm is-primary"
            disabled={running !== null}
            onClick={() => void start().catch(fail)}
          >
            <span className="k-label">{t("start")}</span>
          </button>
          <button type="button" className="k-btn is-sm" disabled={history.busy} onClick={() => void history.open()}>
            <span className="k-label">{t("history")}</span>
          </button>
        </SettingsRow>
        <SettingsRow
          icon={<Library size={16} strokeWidth={1.75} trigger="none" />}
          title={t("scope")}
          meta={
            currentPreview ? t("estimate", { size: formatBytes(currentPreview.estimate.totalBytes) }) : t("estimating")
          }
          below={
            <>
              {narrowed !== null && (
                <CheckList label={t("libraries")} hideLabel>
                  {libraries.map(({ library }) => (
                    <CheckItem
                      key={library.id}
                      checked={narrowed.ids.includes(library.id)}
                      onCheckedChange={(on) => toggleLibrary(library.id, on)}
                    >
                      {library.name}
                    </CheckItem>
                  ))}
                  <CheckItem
                    checked={narrowed.includeLinked}
                    onCheckedChange={(on) => select({ ...narrowed, includeLinked: on })}
                  >
                    {t("includeLinked")}
                  </CheckItem>
                </CheckList>
              )}
              {layoutPreview !== null && <PreviewView preview={layoutPreview} pending={currentPreview === null} />}
            </>
          }
        >
          <Select
            label={t("scope")}
            value={narrowed === null ? "all" : "libraries"}
            onChange={(value) => {
              if (value === "all") {
                if (narrowed !== null) select({ kind: "all" });
                return;
              }
              if (narrowed !== null || !librariesReady) return;
              select({ kind: "libraries", ids: [], includeLinked: true });
            }}
            options={[
              { value: "all", label: t("all") },
              { value: "libraries", label: t("selected"), disabled: narrowed === null && !librariesReady },
            ]}
            fit
          />
        </SettingsRow>
      </SettingsGroup>
      {readNotice}
      {errorView}
    </section>
  );
}

function PreviewView({ preview, pending }: { preview: BackupPreview; pending: boolean }) {
  const { t } = useTranslation("backup");
  const { scope, estimate, targetFreeBytes } = preview;
  const unavailableKey =
    estimate.unavailable.length === scope.libraries.length ? "preview.noneReadable" : "preview.unavailable";
  const names = (list: { name: string }[]) => list.map((entry) => entry.name).join(t("separator")) || t("none");
  return (
    <div className="backup-preview" role="group" aria-label={t("preview.label")} aria-hidden={pending || undefined}>
      <p>{t("preview.scope", { libraries: names(scope.libraries), groups: names(scope.groups) })}</p>
      <p>
        {t("preview.size", {
          total: formatBytes(estimate.totalBytes),
          fresh: formatBytes(estimate.newBytes),
          count: estimate.newOriginals,
        })}
        {!preview.targetAvailable && t("preview.targetMissing")}
      </p>
      {targetFreeBytes !== null && estimate.newBytes > targetFreeBytes && (
        <p className="k-list-desc is-warn" role="status">
          <WarnIcon />
          {t("preview.lowSpace", { free: formatBytes(targetFreeBytes) })}
        </p>
      )}
      {(scope.uncovered.length > 0 || estimate.unavailable.length > 0) && (
        <ul className="backup-uncovered" aria-label={t("preview.uncovered")}>
          {scope.uncovered.map((u, i) => (
            <li key={i}>{uncoveredText(u)}</li>
          ))}
          {estimate.unavailable.map((s) => (
            <li key={s.library.id}>
              {t(unavailableKey, { library: s.library.name, reason: storedReasonText(s.reason) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * 自动备份没有完成时的提醒（例如移动盘没插）；下次退出或空闲时再试。每次失败一条出错轻提示，保持到“知道了”，
 * 之后备份成功或换成新的失败时收起（#388）。
 */
export function BackupReminder() {
  const { status } = useBackupStatus();
  const toast = useToast();
  const { t } = useTranslation("backup", { keyPrefix: "reminder" });
  const canRetry = status?.plan.target != null;
  const failure = status?.plan.lastFailure ?? null;
  const shown = useRef<{ at: number; id: string } | null>(null);
  const at = failure?.at.unixMs ?? null,
    reason = failure ? storedReasonText(failure.reason) : "";
  useEffect(() => {
    if (shown.current?.at === at) return;
    if (shown.current) toast.close(shown.current.id);
    shown.current =
      at === null
        ? null
        : {
            at,
            id: toast.error(t("title", { reason }), {
              description: canRetry ? t("retry") : undefined,
              queue: NOTICE_ORDER.backup,
            }),
          };
  }, [toast, at, reason, t, canRetry]);
  useEffect(
    () => () => {
      if (shown.current) toast.close(shown.current.id);
      shown.current = null;
    },
    [toast],
  );
  return null;
}
