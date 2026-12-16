import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  FolderOpen,
  FolderPlus,
  Library,
  Plus,
  RotateCcw,
  RotateCw,
  Sliders,
} from "kubai-icons-react/line";
import type { LibraryInfo } from "../bindings/LibraryInfo";
import { describeCommandError, errorText, libraryFormatIssue } from "../ipc/commandError";
import { useLibraryMaintenance } from "./LibraryMaintenance";
import { pickFolder, registerLibrary, unregisterLibrary } from "../ipc";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { invalidateRegisteredLibraries, useRegisteredLibraries } from "./workspaceDirectoriesMirror";
import { DialogShell } from "../ui/DialogShell";
import { BrandMark } from "../ui/BrandMark";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { useToast } from "../ui/Toast";
import { WarnIcon } from "../ui/WarnIcon";
import { Tip } from "../ui/Tip";
import { offerUndoRemoval } from "./undoRemoval";
import { chooseBackupFile, chooseSharePackage } from "../backup/kinshokoFile";

/**
 * 本设备的资料库登记与取消登记（界面称“图库”，design/ui-system/interface-terms.md）。
 * `menu`：侧栏标题行“图库 ＋”（方案 D，#113）：＋ 菜单为打开 / 新建 / 管理。画师不选“当前图库”
 * （ADR-0008），这里没有切换；`inline`：还没有图库时的欢迎页（#172 原型 A：先选新建或打开，新建再填表）。
 * 打开菜单或管理对话框时重新读取登记，不可用的登记仍可重新连接（重新检查）或移除。
 */
export function LibraryPicker({
  ready = true,
  onChanged,
  onCreate,
  blocked = false,
  layout = "menu",
}: {
  /** 启动时后端还没打开上次的资料库：先不让操作。 */
  ready?: boolean;
  onChanged: (library: LibraryInfo | null) => void;
  onCreate: () => void;
  blocked?: boolean;
  layout?: "menu" | "inline";
}) {
  const { t } = useTranslation("library");
  const registrations = useRegisteredLibraries(ready);
  const maintenance = useLibraryMaintenance();
  const entries = registrations.value ?? [];
  const [busy, setBusy] = useState(false);
  const [managing, setManaging] = useState(false);
  const toast = useToast();
  const disabled = busy || blocked || !ready;

  // 读取失败只报一次；提示行为照旧是直接弹 toast，不走 onError。
  useMirrorErrorReport(registrations.error, (error) => toast.error(errorText(error)));

  function fail(message: string) {
    toast.error(message);
  }
  const refresh = () => invalidateRegisteredLibraries();
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      fail(errorText(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const register = () =>
    run(async () => {
      const root = await pickFolder();
      if (!root) return;
      try {
        onChanged(await registerLibrary(root));
      } catch (error) {
        if (!maintenance || libraryFormatIssue(error) !== "upgrade") throw error;
        await maintenance.openSelected(root);
        setManaging(false);
      }
    });
  const remove = (id: string) =>
    run(async () => {
      const entry = entries.find((e) => e.library.id === id);
      await unregisterLibrary(id);
      onChanged(null);
      if (entry && !entry.unavailable)
        offerUndoRemoval(toast, entry.library, (root) => run(async () => onChanged(await registerLibrary(root))), fail);
    });

  const status = (
    <>
      {busy && (
        <span className="sr-only" role="status">
          {t("picker.busy")}
        </span>
      )}
    </>
  );

  if (layout === "inline")
    return (
      <div className="welcome">
        <section className="welcome-card" aria-labelledby="welcome-title">
          <div className="welcome-head">
            <BrandMark size={48} />
            <h1 id="welcome-title" className="k-title">
              {t("welcome.title")}
            </h1>
          </div>
          <div className="welcome-choices">
            <button
              type="button"
              className="welcome-choice is-main"
              disabled={disabled}
              aria-labelledby="welcome-create"
              onClick={onCreate}
              data-kubai-trigger
            >
              <span className="welcome-choice-tile" aria-hidden="true">
                <FolderPlus size={20} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="welcome-choice-text">
                <b id="welcome-create">{t("welcome.create")}</b>
              </span>
              <ChevronRight
                size={16}
                aria-hidden="true"
                className="welcome-choice-chev"
                trigger="none"
                strokeWidth={1.75}
              />
            </button>
            <button
              type="button"
              className="welcome-choice"
              disabled={disabled}
              aria-labelledby="welcome-open"
              onClick={() => void register()}
              data-kubai-trigger
            >
              <span className="welcome-choice-tile" aria-hidden="true">
                <FolderOpen size={20} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="welcome-choice-text">
                <b id="welcome-open">{t("welcome.open")}</b>
              </span>
              <ChevronRight
                size={16}
                aria-hidden="true"
                className="welcome-choice-chev"
                trigger="none"
                strokeWidth={1.75}
              />
            </button>
            <button
              type="button"
              className="welcome-choice"
              disabled={disabled}
              aria-labelledby="welcome-restore"
              onClick={() => void run(chooseBackupFile)}
              data-kubai-trigger
            >
              <span className="welcome-choice-tile" aria-hidden="true">
                <RotateCcw size={20} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="welcome-choice-text">
                <b id="welcome-restore">{t("welcome.restore")}</b>
              </span>
              <ChevronRight
                size={16}
                aria-hidden="true"
                className="welcome-choice-chev"
                trigger="none"
                strokeWidth={1.75}
              />
            </button>
            <button
              type="button"
              className="welcome-choice"
              disabled={disabled}
              aria-labelledby="welcome-import-share"
              onClick={() => void run(chooseSharePackage)}
              data-kubai-trigger
            >
              <span className="welcome-choice-tile" aria-hidden="true">
                <Library size={20} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="welcome-choice-text">
                <b id="welcome-import-share">{t("welcome.importShare")}</b>
              </span>
              <ChevronRight
                size={16}
                aria-hidden="true"
                className="welcome-choice-chev"
                trigger="none"
                strokeWidth={1.75}
              />
            </button>
          </div>
          {status}
        </section>
      </div>
    );

  return (
    <>
      <div className="pane-library-title">
        <h2 className="k-title">{t("picker.title")}</h2>
        <Menu.Root
          modal={false}
          onOpenChange={(open) => {
            if (open) refresh();
          }}
        >
          <Tip label={t("picker.addLabel")}>
            <Menu.Trigger
              className="k-icon-btn lib-add"
              aria-label={t("picker.addLabel")}
              disabled={!ready}
              data-kubai-trigger
            >
              <Plus size={15} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </Menu.Trigger>
          </Tip>
          <MenuPopup width={200} label={t("picker.title")}>
            <MenuItem
              icon={<FolderOpen size={14} trigger="parent" strokeWidth={1.75} />}
              disabled={disabled}
              onClick={() => void register()}
            >
              {t("picker.open")}
            </MenuItem>
            <MenuItem
              icon={<FolderPlus size={14} trigger="parent" strokeWidth={1.75} />}
              disabled={disabled}
              onClick={onCreate}
            >
              {t("picker.create")}
            </MenuItem>
            <MenuItem
              icon={<Sliders size={14} trigger="parent" strokeWidth={1.75} />}
              onClick={() => {
                refresh();
                maintenance?.dismissNotice();
                setManaging(true);
              }}
            >
              {t("picker.manage")}
            </MenuItem>
          </MenuPopup>
        </Menu.Root>
      </div>
      {status}
      <DialogShell
        open={managing}
        onOpenChange={setManaging}
        purpose="info"
        showClose={false}
        title={t("manage.title")}
        className="library-manage"
        footer={
          <>
            <button
              type="button"
              className="k-btn"
              disabled={disabled}
              onClick={() => void register()}
              data-kubai-trigger
            >
              <FolderOpen size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              <span className="k-label">{t("picker.open")}</span>
            </button>
            <button
              type="button"
              className="k-btn"
              disabled={disabled}
              onClick={() => {
                setManaging(false);
                onCreate();
              }}
              data-kubai-trigger
            >
              <FolderPlus size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              <span className="k-label">{t("picker.create")}</span>
            </button>
            <span className="k-grow" />
            <button type="button" className="k-btn is-primary" onClick={() => setManaging(false)}>
              <span className="k-label">{t("manage.done")}</span>
            </button>
          </>
        }
      >
        {entries.length > 0 ? (
          <ul className="k-list library-list" aria-label={t("manage.listLabel")}>
            {entries.map(({ library, unavailable }) => {
              const format = libraryFormatIssue(unavailable);
              const action = format === "upgrade" ? "upgrade" : !unavailable ? "move" : null;
              return (
                <li key={library.id} className="k-list-row">
                  <span className="k-list-icon" aria-hidden="true">
                    <Library size={16} trigger="none" strokeWidth={1.75} />
                  </span>
                  <div className="k-list-text">
                    <div className="k-list-title">{library.name}</div>
                    <Tip label={library.root} align="start">
                      <div className="k-list-desc">{library.root}</div>
                    </Tip>
                    {unavailable && !format && (
                      <p className="k-list-desc is-warn" role="status">
                        <WarnIcon />
                        {describeCommandError(unavailable)}
                      </p>
                    )}
                  </div>
                  <div className="k-list-end">
                    <span className={`k-pill${unavailable ? " is-warn" : " is-ok"}`}>
                      {unavailable && <WarnIcon />}
                      <span className="k-label">
                        {format === "upgrade"
                          ? t("maintenance.pending")
                          : format === "update"
                            ? t("maintenance.update")
                            : unavailable
                              ? t("manage.offline")
                              : t("manage.online")}
                      </span>
                    </span>
                    {action && maintenance && (
                      <button
                        type="button"
                        className="k-btn is-sm"
                        disabled={disabled}
                        aria-label={t(`maintenance.${action}Label`, { name: library.name })}
                        onClick={() => {
                          setManaging(false);
                          if (action === "upgrade") maintenance.upgrade([library]);
                          else maintenance.move(library);
                        }}
                      >
                        <span className="k-label">{t(`maintenance.${action}Action`)}</span>
                      </button>
                    )}
                    {unavailable && !format && (
                      <button
                        type="button"
                        className="k-btn is-sm"
                        disabled={disabled}
                        onClick={refresh}
                        data-kubai-trigger
                      >
                        <RotateCw size={13} aria-hidden="true" trigger="parent" strokeWidth={2} />
                        <span className="k-label">{t("manage.reconnect")}</span>
                      </button>
                    )}
                    <Tip label={t("manage.removeTitle")}>
                      <button
                        type="button"
                        className="k-btn is-sm"
                        disabled={disabled}
                        aria-label={t("manage.removeLabel", { name: library.name })}
                        onClick={() => void remove(library.id)}
                      >
                        <span className="k-label">{t("manage.remove")}</span>
                      </button>
                    </Tip>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="k-dialog-desc">{t("manage.none")}</p>
        )}
      </DialogShell>
    </>
  );
}
