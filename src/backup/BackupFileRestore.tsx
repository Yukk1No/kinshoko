import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FolderPlus, Pencil, XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { ApplicationSettingsPreview } from "../bindings/ApplicationSettingsPreview";
import type { ApplicationSettingsRestored } from "../bindings/ApplicationSettingsRestored";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import type { PlannedName } from "../bindings/PlannedName";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { SettingsSource } from "../bindings/SettingsSource";
import { groupLabel } from "../desktop/groupLabel";
import { FolderField } from "../library/FolderField";
import {
  describeCommandError,
  errorText,
  pickFolder,
  planRestoreNames,
  previewApplicationSettings,
  restoreApplicationSettings,
  restoreBackupFile,
} from "../ipc";
import { CheckAction, CheckItem, CheckList } from "../ui/Checkbox";
import { AlertDialog, DialogShell } from "../ui/DialogShell";
import { nameEditKey } from "../ui/NameInput";
import { RetryNotice } from "../ui/RetryNotice";
import { SettingsSubpage } from "../ui/SettingsList";
import { WarnIcon } from "../ui/WarnIcon";
import { stampText, useRestoreRegistration } from "../settings/SnapshotRestore";
import { rememberViewerBackground } from "../viewer/background";
import { ReplacePreview, type Done } from "./BackupFileResult";
import { RestoreOutcome, type SettingsOutcome } from "./RestoreOutcome";
import { OpenRestoredCopy } from "./OpenRestoredCopy";
import { RestoreProgress } from "./RestoreProgress";
import { isErrorCode } from "../ipc/commandError";

export type RestoreSettings = (source: SettingsSource, fingerprint: string) => Promise<ApplicationSettingsRestored>;

/**
 * 从备份文件恢复（ADR 0019、0021）：按整个图库、整个参考组与偏好设置勾选，恢复成独立副本，不改自动备份。
 * 参考组缺它依赖的图库时，要么带上图库、要么跳过此组；同一份备份恢复过时先问打开还是另建；
 * 本机改过偏好时替换前再确认一次。
 */
export function BackupFileRestore({
  view,
  restoreSettings = restoreApplicationSettings,
  inSettings = false,
  onBusyChange,
  ...props
}: {
  view: BackupPackageView;
  onClose: () => void;
  restoreSettings?: RestoreSettings;
  /** 显示成设置窗里的一页（左上角返回备份），不另开对话框。 */
  inSettings?: boolean;
  /** 恢复期间为真：外面据此不让关、不让切走。 */
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const ids = useId();
  const { preview } = view;
  const [copies, setCopies] = useState(view.copies);
  const { snapshot } = preview;
  // 设置里的这一页是自己关的（返回、取消、完成）：焦点回到进来的“选文件”按钮。切到别的分页不经过这里，焦点跟着分页走。
  const onClose = () => {
    if (!inSettings) return props.onClose();
    flushSync(props.onClose);
    document.querySelector<HTMLElement>('[data-subpage-entry="backupFile"]')?.focus();
  };
  const existing = [...copies.libraries, ...copies.waiting.flatMap((r) => r.libraries), ...copies.groups];
  const pendingCopy = copies.waiting[0];
  const [askCopies, setAskCopies] = useState(existing.length > 0);
  // `name` 是画师改的名字，空字符串表示用默认名。
  const [libraries, setLibraries] = useState(() =>
    Object.fromEntries(
      snapshot.libraries.map((l) => [l.id, { on: true, name: "", beforeEdit: null as string | null }]),
    ),
  );
  const [groups, setGroups] = useState(() => Object.fromEntries(snapshot.groups.map((g) => [g.id, true])));
  const [settings, setSettings] = useState(preview.settings && view.settingsDefault);
  const [into, setInto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ApplicationSettingsPreview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const chooser = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  // 偏好设置直接从备份文件里的那一段读，不另存文件。
  const settingsSource: SettingsSource = { kind: "backupFile", path: view.path, packageId: preview.packageId };
  // 读到的那一份偏好设置的指纹：确认过的、或第一次替换时读到的；“重试设置”沿用它，包变了就不替换。
  const settingsFingerprint = useRef<string | null>(null);

  const libraryName = (id: string) => snapshot.libraries.find((l) => l.id === id)?.name ?? id;
  /** 勾上的参考组还缺哪些图库。 */
  const missing = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const { group, libraries: needs } of preview.groupLibraries) {
      if (!groups[group]) continue;
      const lacking = needs.filter((id) => !libraries[id]?.on);
      if (lacking.length) out.set(group, lacking);
    }
    return out;
  }, [preview.groupLibraries, groups, libraries]);
  const chosenLibraries = snapshot.libraries.filter((l) => libraries[l.id]?.on);
  const chosenGroups = snapshot.groups.filter((g) => groups[g.id]);
  const content = chosenLibraries.length + chosenGroups.length > 0;

  // 恢复出的图库叫什么由后端按真正恢复的规则算（含重名序号），预览照写；改的名字重名时就地提示。
  const nameRequest = JSON.stringify([
    into,
    chosenLibraries.map((l) => ({ id: l.id, name: l.name, chosen: libraries[l.id].name.trim() || null })),
  ]);
  const [retry, setRetry] = useState(0);
  // 即使改回同一个名字，也只认这一轮核对的结果。
  const request = useMemo(() => ({ key: nameRequest, retry }), [nameRequest, retry]);
  const [plan, setPlan] = useState<{
    request: typeof request;
    names?: Map<string, PlannedName>;
    error?: string;
  } | null>(null);
  const editingName = useEffectEvent(() => Object.values(libraries).some((l) => l.beforeEdit !== null));
  const planSeq = useRef(0);
  useEffect(() => {
    if (done) return;
    const [dir, requests] = JSON.parse(request.key);
    if (!requests.length) return;
    const seq = ++planSeq.current;
    const check = async () => {
      try {
        const names = await planRestoreNames(dir, requests);
        if (seq === planSeq.current) setPlan({ request, names: new Map(names.map((n) => [n.id, n])) });
      } catch (e) {
        if (seq === planSeq.current) setPlan({ request, error: errorText(e) });
      }
    };
    const timer = editingName() ? window.setTimeout(check, 200) : undefined;
    if (timer === undefined) void check();
    return () => {
      window.clearTimeout(timer);
      planSeq.current++;
    };
  }, [request, done]);
  const reportBusy = useEffectEvent((now: boolean) => onBusyChange?.(now));
  useEffect(() => {
    reportBusy(busy);
    return () => reportBusy(false);
  }, [busy]);
  const currentPlan = plan?.request === request ? plan : null;
  const planned = (id: string) => currentPlan?.names?.get(id);
  const namesReady = chosenLibraries.length === 0 || chosenLibraries.every((l) => planned(l.id)?.taken === false);
  const ready = !busy && missing.size === 0 && (content || settings) && (!content || into !== null) && namesReady;
  const setLibrary = (id: string, change: Partial<(typeof libraries)[string]>) =>
    setLibraries((all) => ({ ...all, [id]: { ...all[id], ...change } }));

  const replaceSettings = async (): Promise<SettingsOutcome> => {
    try {
      settingsFingerprint.current ??= (await previewApplicationSettings(settingsSource)).fingerprint;
      const restored = await restoreSettings(settingsSource, settingsFingerprint.current);
      rememberViewerBackground(restored.settings.viewerBackground ?? "mid");
      return { ok: true, problems: restored.problems.map(describeCommandError) };
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  };

  /** 恢复勾选的图库与参考组；`withSettings` 时随后替换偏好设置。 */
  const run = async (withSettings: boolean) => {
    setBusy(true);
    setError(null);
    try {
      let report: RestoreReport | null = null;
      if (content && into !== null) {
        // 只传画师改过的名字；没改的由后端按默认名起，与预览相同。
        const names = Object.fromEntries(
          chosenLibraries.map((l) => [l.id, libraries[l.id].name.trim()] as const).filter(([, name]) => name !== ""),
        );
        report = await restoreBackupFile(
          view.path,
          preview.packageId,
          { libraries: chosenLibraries.map((l) => l.id), groups: chosenGroups.map((g) => g.id), names },
          into,
        );
      }
      setDone({ report, settings: withSettings ? await replaceSettings() : null });
    } catch (e) {
      // 画师自己取消的：写下的已撤回，留在对话框里可以再恢复。
      if (!isErrorCode(e, "restoreCancelled")) setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const needsConfirmation = settings && !view.settingsDefault;
  const restore = async () => {
    if (!needsConfirmation) return run(settings);
    // 本机改过偏好：先读出包里的偏好，列出替换后的结果再确认。
    setBusy(true);
    setError(null);
    try {
      const read = await previewApplicationSettings(settingsSource);
      settingsFingerprint.current = read.fingerprint;
      setConfirm(read);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const decide = (replace: boolean) => {
    setConfirm(null);
    if (!replace && !content) return;
    void run(replace);
  };

  const retrySettings = async () => {
    setBusy(true);
    const outcome = await replaceSettings();
    setDone((d) => d && { ...d, settings: outcome });
    setBusy(false);
  };

  const choose = async () => {
    try {
      const dir = await pickFolder();
      if (dir) setInto(dir);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const waiting = pendingCopy ?? done?.report?.unregistered ?? null;
  const joining = useRestoreRegistration(
    waiting,
    (unregistered) => {
      if (pendingCopy) {
        // 重开备份时也按批次补登记。只把这次加入的移到可打开的副本里。
        const added = pendingCopy.libraries.filter((l) => !unregistered?.libraries.some((left) => left.id === l.id));
        setCopies({
          ...copies,
          libraries: [...added, ...copies.libraries],
          waiting: [...(unregistered ? [unregistered] : []), ...copies.waiting.slice(1)],
        });
      } else {
        setDone((d) => d && { ...d, report: d.report && { ...d.report, unregistered } });
      }
    },
    (e) => setError(errorText(e)),
  );
  const settingsFailed = done?.settings?.ok === false;
  const next = waiting
    ? { label: t(joining.busy ? "adding" : "addToList"), run: () => void joining.run() }
    : settingsFailed
      ? { label: t("retrySettings"), run: () => void retrySettings() }
      : null;
  const footer = done ? (
    <>
      <span className="k-grow" />
      {/* 还差一步时，那一步是主按钮；图库没加入列表的可以留到以后，侧栏里一直有它。
          “恢复”按钮恢复时被禁用、完成后被换掉，焦点交给下一步；key 让每一步的按钮新挂载，焦点跟着走。 */}
      {next && (
        <button key="close" type="button" className="k-btn is-quiet" disabled={busy || joining.busy} onClick={onClose}>
          <span className="k-label">{t(waiting ? "later" : "done")}</span>
        </button>
      )}
      {/* 两步都没做完时各有各的按钮：图库一直加不进列表，也不挡住重试设置（ADR 0021）。 */}
      {waiting && settingsFailed && (
        <button type="button" className="k-btn" disabled={busy || joining.busy} onClick={() => void retrySettings()}>
          <span className="k-label">{t("retrySettings")}</span>
        </button>
      )}
      <button
        key={waiting ? (settingsFailed ? "add" : "add-only") : next ? "settings" : "done"}
        type="button"
        className={next ? "k-btn is-primary" : "k-btn is-quiet"}
        disabled={busy || joining.busy}
        onClick={next?.run ?? onClose}
        autoFocus
      >
        <span className="k-label">{next?.label ?? t("done")}</span>
      </button>
    </>
  ) : askCopies ? (
    <>
      <span className="k-grow" />
      <button type="button" className="k-btn is-quiet" onClick={onClose}>
        <span className="k-label">{t("cancel")}</span>
      </button>
      {copies.libraries.length > 0 && <OpenRestoredCopy copies={copies} onClose={onClose} onError={setError} />}
      {pendingCopy ? (
        <button type="button" className="k-btn is-primary" disabled={joining.busy} onClick={() => void joining.run()}>
          <span className="k-label">{t(joining.busy ? "adding" : "addToList")}</span>
        </button>
      ) : (
        <button
          type="button"
          className="k-btn"
          onClick={(e) => {
            // 这个按钮会被换掉，下一步先选存放位置；只恢复偏好设置时直接勾选。
            const dialog = e.currentTarget.closest<HTMLElement>(".k-dialog");
            flushSync(() => setAskCopies(false));
            (chooser.current ?? dialog?.querySelector<HTMLElement>('[role="checkbox"]'))?.focus();
          }}
        >
          <span className="k-label">{t("newCopy")}</span>
        </button>
      )}
    </>
  ) : (
    <>
      <span className="k-grow" />
      <button type="button" className="k-btn is-quiet" disabled={busy} onClick={onClose}>
        <span className="k-label">{t("cancel")}</span>
      </button>
      <button
        type="button"
        className={needsConfirmation ? "k-btn" : "k-btn is-primary"}
        disabled={!ready}
        onClick={() => void restore()}
      >
        <span className="k-label">{t("restore")}</span>
      </button>
    </>
  );

  const description = t("createdAt", { at: stampText(snapshot.createdAt) });
  const body = (
    <>
      {done ? (
        <RestoreOutcome report={done.report} settings={done.settings} reason={joining.reason} again={joining.again} />
      ) : askCopies ? (
        <>
          <p className="backup-file-copies">
            {t("copies", { names: existing.map((c) => c.name).join(t("separator")) })}
          </p>
          {joining.reason && <p className="k-list-desc is-warn">{joining.reason}</p>}
        </>
      ) : (
        <>
          {content && (
            <FolderField
              label={t("into")}
              path={into}
              disabled={busy}
              chooserRef={chooser}
              onChoose={() => void choose()}
            />
          )}
          {snapshot.libraries.length > 0 && (
            <CheckList label={t("libraries")} disabled={busy}>
              {snapshot.libraries.map((l) => {
                const state = libraries[l.id];
                return (
                  <CheckItem
                    key={l.id}
                    checked={state.on}
                    onCheckedChange={(on) => setLibrary(l.id, { on })}
                    below={
                      state.on && (
                        <>
                          {state.beforeEdit !== null ? (
                            <input
                              className="k-input"
                              aria-label={t("rename", { name: l.name })}
                              aria-invalid={planned(l.id)?.taken || undefined}
                              aria-describedby={planned(l.id)?.taken ? `${ids}-taken-${l.id}` : undefined}
                              value={state.name}
                              autoFocus
                              onChange={(e) => setLibrary(l.id, { name: e.currentTarget.value })}
                              onBlur={() => setLibrary(l.id, { beforeEdit: null })}
                              onKeyDown={(e) => {
                                const action = nameEditKey(e);
                                if (!action) return;
                                const row = e.currentTarget.parentElement;
                                const name = action === "cancel" ? state.beforeEdit! : state.name;
                                flushSync(() => setLibrary(l.id, { beforeEdit: null, name }));
                                row?.querySelector("button")?.focus();
                              }}
                            />
                          ) : (
                            <>
                              <span className="k-description">
                                {t("willCreate", { name: planned(l.id)?.name ?? "…" })}
                              </span>
                              <CheckAction
                                icon={Pencil}
                                tip={t("renameShort")}
                                label={t("rename", { name: l.name })}
                                onClick={() =>
                                  setLibrary(l.id, {
                                    beforeEdit: state.name,
                                    name: state.name || (planned(l.id)?.name ?? ""),
                                  })
                                }
                              />
                            </>
                          )}
                          {planned(l.id)?.taken && (
                            <span
                              id={`${ids}-taken-${l.id}`}
                              className="k-list-desc is-warn backup-file-taken"
                              role="status"
                            >
                              <WarnIcon />
                              {t("nameTaken")}
                            </span>
                          )}
                        </>
                      )
                    }
                  >
                    {l.name}
                  </CheckItem>
                );
              })}
            </CheckList>
          )}
          {chosenLibraries.length > 0 && !currentPlan && (
            <p className="k-description" role="status">
              {t("checkingNames")}
            </p>
          )}
          {currentPlan?.error && (
            <RetryNotice
              variant="inline"
              reason={currentPlan.error}
              label={t("retryNames")}
              onRetry={() => setRetry((n) => n + 1)}
            />
          )}
          {snapshot.groups.length > 0 && (
            <CheckList className="backup-file-secondary" label={t("groups")} disabled={busy}>
              {snapshot.groups.map((g) => {
                const lacking = missing.get(g.id);
                const createdAt = preview.groupLibraries.find(({ group }) => group === g.id)?.createdAt;
                return (
                  <CheckItem
                    key={g.id}
                    checked={groups[g.id]}
                    onCheckedChange={(on) => setGroups((all) => ({ ...all, [g.id]: on }))}
                    actions={
                      lacking && (
                        <>
                          <CheckAction
                            icon={FolderPlus}
                            label={t("bringLibrary")}
                            onClick={() => {
                              for (const id of lacking) setLibrary(id, { on: true });
                            }}
                          />
                          <CheckAction
                            icon={XSmall}
                            label={t("skipGroup")}
                            onClick={() => setGroups((all) => ({ ...all, [g.id]: false }))}
                          />
                        </>
                      )
                    }
                    below={
                      lacking && (
                        <span className="k-list-desc is-warn k-grow" role="status">
                          <WarnIcon />
                          {t("needs", { libraries: lacking.map(libraryName).join(t("separator")) })}
                        </span>
                      )
                    }
                  >
                    {createdAt == null ? g.name.trim() || t("unnamedGroup") : groupLabel({ name: g.name, createdAt })}
                  </CheckItem>
                );
              })}
            </CheckList>
          )}
          {preview.settings && (
            <CheckList className="backup-file-secondary" label={t("settings")} disabled={busy}>
              <CheckItem checked={settings} onCheckedChange={setSettings}>
                {t("settingsItem")}
              </CheckItem>
            </CheckList>
          )}
          {preview.skippedSections.length > 0 && <p className="k-list-desc">{t("skipped")}</p>}
          {busy && (
            <p>
              <RestoreProgress busyText={t("busy")} onError={(e) => setError(errorText(e))} />
            </p>
          )}
        </>
      )}
      {error && (
        <p className="k-error-text" role="alert">
          {error}
        </p>
      )}
      <AlertDialog
        open={confirm !== null}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t("replaceTitle")}
        cancelRef={keepRef}
        footer={
          <>
            <span className="k-grow" />
            <button ref={keepRef} type="button" className="k-btn" onClick={() => decide(false)}>
              <span className="k-label">{t("keepLocal")}</span>
            </button>
            <button type="button" className="k-btn is-primary" onClick={() => decide(true)}>
              <span className="k-label">{t("replaceSettings")}</span>
            </button>
          </>
        }
      >
        {confirm && <ReplacePreview preview={confirm} />}
      </AlertDialog>
    </>
  );
  const title = done?.report?.groups.length && !done.report.libraries.length ? t("groupsTitle") : t("title");
  if (inSettings)
    return (
      <SettingsSubpage
        title={title}
        description={description}
        back={t("backToBackup")}
        busy={busy}
        onBack={onClose}
        footer={footer}
        className="backup-file-page"
      >
        {body}
      </SettingsSubpage>
    );
  return (
    <DialogShell
      open
      purpose="form"
      busy={busy}
      title={title}
      description={description}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      initialFocus={!askCopies && content && !into ? chooser : undefined}
      className="backup-file-dialog"
      footer={footer}
    >
      {body}
    </DialogShell>
  );
}
