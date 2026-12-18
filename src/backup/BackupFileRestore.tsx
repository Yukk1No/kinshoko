import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FolderOpen, FolderPlus, Pencil, X } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { ApplicationSettingsPreview } from "../bindings/ApplicationSettingsPreview";
import type { ApplicationSettingsRestored } from "../bindings/ApplicationSettingsRestored";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import type { PlannedName } from "../bindings/PlannedName";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { SettingsSource } from "../bindings/SettingsSource";
import { groupLabel } from "../desktop/groupLabel";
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
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { RestoreResult, stampText } from "../settings/Backup";
import { rememberViewerBackground } from "../viewer/background";
import { OpenRestoredCopy } from "./OpenRestoredCopy";
import { RestoreProgress } from "./RestoreProgress";
import { isErrorCode } from "../ipc/commandError";

export type RestoreSettings = (source: SettingsSource, fingerprint: string) => Promise<ApplicationSettingsRestored>;

/** 偏好设置的结果：`problems` 是已替换但没完全生效的部分。 */
type SettingsOutcome = { ok: true; problems: string[] } | { ok: false; error: string };
type Done = { report: RestoreReport | null; settings: SettingsOutcome | null };

/**
 * 从备份文件恢复（ADR 0019、0021）：按整个图库、整个参考组与偏好设置勾选，恢复成独立副本，不改自动备份。
 * 参考组缺它依赖的图库时，要么带上图库、要么跳过此组；同一份备份恢复过时先问打开还是另建；
 * 本机改过偏好时替换前再确认一次。
 */
export function BackupFileRestore({
  view,
  onClose,
  restoreSettings = restoreApplicationSettings,
}: {
  view: BackupPackageView;
  onClose: () => void;
  restoreSettings?: RestoreSettings;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const { t: locationText } = useTranslation("library", { keyPrefix: "create" });
  const ids = useId();
  const { preview, copies } = view;
  const { snapshot } = preview;
  const [askCopies, setAskCopies] = useState(copies.libraries.length + copies.groups.length > 0);
  // `name` 是画师改的名字，空字符串表示用默认名。
  const [libraries, setLibraries] = useState(() =>
    Object.fromEntries(snapshot.libraries.map((l) => [l.id, { on: true, name: "", editing: false }])),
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
  const [plan, setPlan] = useState<{ request: string; names: Map<string, PlannedName> } | null>(null);
  const planSeq = useRef(0);
  useEffect(() => {
    if (done) return;
    const seq = ++planSeq.current;
    const [dir, requests] = JSON.parse(nameRequest);
    planRestoreNames(dir, requests).then(
      (names) => {
        if (seq === planSeq.current) setPlan({ request: nameRequest, names: new Map(names.map((n) => [n.id, n])) });
      },
      (e) => {
        if (seq === planSeq.current) setError(errorText(e));
      },
    );
  }, [nameRequest, done]);
  const planned = (id: string) => plan?.names.get(id);
  const namesReady =
    chosenLibraries.length === 0 ||
    (plan?.request === nameRequest && chosenLibraries.every((l) => !planned(l.id)?.taken));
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

  const restore = async () => {
    if (!settings || view.settingsDefault) return run(settings);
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

  const footer = done ? (
    <>
      <span className="k-grow" />
      {/* “恢复”按钮恢复时被禁用、完成后被换掉，焦点交给下一步；key 让它新挂载而不是复用“取消”的节点。 */}
      <button key="done" type="button" className="k-btn is-primary" disabled={busy} onClick={onClose} autoFocus>
        <span className="k-label">{t("done")}</span>
      </button>
    </>
  ) : askCopies ? (
    <>
      <span className="k-grow" />
      <button type="button" className="k-btn" onClick={onClose}>
        <span className="k-label">{t("cancel")}</span>
      </button>
      <OpenRestoredCopy libraries={copies.libraries} onClose={onClose} onError={setError} />
      <button
        type="button"
        className="k-btn is-primary"
        onClick={(e) => {
          // 这个按钮会被换掉，下一步先选存放位置；只恢复偏好设置时直接勾选。
          const dialog = e.currentTarget.closest<HTMLElement>(".k-dialog");
          flushSync(() => setAskCopies(false));
          (chooser.current ?? dialog?.querySelector<HTMLElement>('[role="checkbox"]'))?.focus();
        }}
      >
        <span className="k-label">{t("newCopy")}</span>
      </button>
    </>
  ) : (
    <>
      <span className="k-grow" />
      <button type="button" className="k-btn" disabled={busy} onClick={onClose}>
        <span className="k-label">{t("cancel")}</span>
      </button>
      <button type="button" className="k-btn is-primary" disabled={!ready} onClick={() => void restore()}>
        <span className="k-label">{t("restore")}</span>
      </button>
    </>
  );

  return (
    <DialogShell
      open
      purpose="form"
      busy={busy}
      title={t("title")}
      description={t("createdAt", { at: stampText(snapshot.createdAt) })}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      initialFocus={!askCopies && content && !into ? chooser : undefined}
      className="backup-file-dialog"
      footer={footer}
    >
      {done ? (
        <DoneView done={done} busy={busy} onRetrySettings={() => void retrySettings()} />
      ) : askCopies ? (
        <p className="backup-file-copies">
          {t("copies", { names: [...copies.libraries, ...copies.groups].map((c) => c.name).join(t("separator")) })}
        </p>
      ) : (
        <>
          {content && (
            <div className="k-field" role="group" aria-labelledby={`${ids}-into`}>
              <span className="k-section-label" id={`${ids}-into`}>
                {t("into")}
              </span>
              <div className={`create-library-path${into ? " is-set" : ""}`}>
                <FolderOpen size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />
                <Tip label={into ?? ""} align="start">
                  <span className="create-library-path-text">{into ?? locationText("notChosen")}</span>
                </Tip>
                <button
                  ref={chooser}
                  aria-label={into ? locationText("changeLocation") : locationText("chooseLocation")}
                  type="button"
                  className="k-btn is-sm is-quiet"
                  disabled={busy}
                  onClick={() => void choose()}
                >
                  <span className="k-label">{into ? locationText("change") : locationText("choose")}</span>
                </button>
              </div>
            </div>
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
                    actions={
                      state.on &&
                      !state.editing && (
                        <CheckAction
                          icon={Pencil}
                          tip={t("renameShort")}
                          label={t("rename", { name: l.name })}
                          onClick={() =>
                            setLibrary(l.id, { editing: true, name: state.name || (planned(l.id)?.name ?? "") })
                          }
                        />
                      )
                    }
                    below={
                      state.on && (
                        <>
                          {state.editing ? (
                            <input
                              className="k-input"
                              aria-label={t("rename", { name: l.name })}
                              aria-invalid={planned(l.id)?.taken || undefined}
                              aria-describedby={planned(l.id)?.taken ? `${ids}-taken-${l.id}` : undefined}
                              value={state.name}
                              autoFocus
                              onChange={(e) => setLibrary(l.id, { name: e.currentTarget.value })}
                              onBlur={() => setLibrary(l.id, { editing: false })}
                            />
                          ) : (
                            <span className="k-description k-grow">
                              {t("willCreate", { name: planned(l.id)?.name ?? "…" })}
                            </span>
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
                            icon={X}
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
    </DialogShell>
  );
}

/** 替换偏好设置前列出实际影响，与 设置 › 备份 › 偏好设置 的确认同一份文字。 */
function ReplacePreview({ preview }: { preview: ApplicationSettingsPreview }) {
  const { t } = useTranslation("backup", { keyPrefix: "settings" });
  return (
    <div className="k-confirm">
      <p>{t("replaces")}</p>
      <p>{t("deletes")}</p>
      <p>
        {t("safeModeAfter")}
        <strong>{preview.safeMode ? t("safeOn") : t("safeOff")}</strong>
        {t("safeModeEnd")}
      </p>
    </div>
  );
}

function DoneView({ done, busy, onRetrySettings }: { done: Done; busy: boolean; onRetrySettings: () => void }) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const failed = done.settings !== null && !done.settings.ok ? done.settings : null;
  return (
    <div className="backup-file-done">
      {done.report && <RestoreResult report={done.report} />}
      {done.settings?.ok && (
        <>
          <p role="status">{t("settingsRestored")}</p>
          {done.settings.problems.length > 0 && (
            <ul className="k-list-desc is-warn" aria-label={t("settingsProblems")}>
              {done.settings.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {failed && (
        <div className="backup-file-retry" role="alert">
          <p className="k-list-desc is-warn">
            <WarnIcon />
            {done.report ? t("librariesOnly") : t("settingsFailed")}
          </p>
          <p className="k-error-text">{failed.error}</p>
          <button type="button" className="k-btn is-sm" disabled={busy} onClick={onRetrySettings}>
            <span className="k-label">{t("retrySettings")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
