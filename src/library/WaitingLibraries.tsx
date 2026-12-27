import { useId, useState } from "react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Library, ListPlus, ListX, MoreHorizontal } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { UnregisteredLibrary } from "../bindings/UnregisteredLibrary";
import type { UnregisteredRestore } from "../bindings/UnregisteredRestore";
import { addToList } from "../backup/addToList";
import { errorText, forgetRestoreRegistration } from "../ipc";
import { describeCommandError } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { BACKUP_STATUS_KEY, backupStatusMirror } from "../state/settings";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { Name } from "../ui/Name";
import { PathText } from "../ui/PathText";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";
import { WarnIcon } from "../ui/WarnIcon";

/**
 * 从备份恢复好、还没加入列表的图库（ADR 0021）：就列在图库该在的地方，加入后原地变成普通的一行。
 * `sidebar`：侧栏图库列表的末尾，样子与未连接的图库相同；`welcome`：还没有别的图库时，欢迎页的入口上方。
 */
export function WaitingLibraries({
  layout = "sidebar",
  onError,
}: {
  layout?: "sidebar" | "welcome";
  /** 读不到备份状态时报一次：不然没加入的图库会悄悄不见。 */
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation(["backup", "library"]);
  const toast = useToast();
  const titleId = useId();
  const { value: status, error } = useBackendMirror(backupStatusMirror, BACKUP_STATUS_KEY);
  useMirrorErrorReport(error, onError);
  const [busy, setBusy] = useState(false);
  const rows = (status?.unregistered ?? []).flatMap((restore) =>
    restore.libraries.map((library) => ({ restore, library })),
  );
  if (rows.length === 0) return null;
  // 同一次恢复的几个图库一起加入：没加入的原因几乎总是同一个。
  const join = async (restore: UnregisteredRestore) => {
    setBusy(true);
    await addToList(restore, toast);
    setBusy(false);
  };
  const forget = async (restore: UnregisteredRestore, library: UnregisteredLibrary) => {
    try {
      await forgetRestoreRegistration(restore.restoreId, library.id);
      // 行一消失就看不出图库还在不在：写明文件夹的位置。
      toast.show({ title: t("waiting.removed"), description: library.root });
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  if (layout === "welcome")
    return (
      <section className="welcome-waiting">
        <h2 id={titleId} className="k-section-label">
          {t("waiting.label")}
        </h2>
        <ul className="k-list k-tray" aria-labelledby={titleId}>
          {rows.map(({ restore, library }) => (
            <li key={library.id} className="k-list-row">
              <span className="k-list-icon" aria-hidden="true">
                <Library size={16} strokeWidth={1.75} trigger="none" />
              </span>
              <div className="k-list-text">
                <div className="k-list-title">{library.name}</div>
                <p className="k-list-desc">
                  <PathText path={library.root} />
                </p>
                <p className="k-list-desc is-warn">
                  <WarnIcon />
                  {describeCommandError(library.reason)}
                </p>
              </div>
              <div className="k-list-end">
                <button type="button" className="k-btn is-sm" disabled={busy} onClick={() => void join(restore)}>
                  <span className="k-label">{t("file.addToList")}</span>
                </button>
                <Tip label={t("library:libraryMenu.remove")}>
                  <button
                    type="button"
                    className="k-icon-btn"
                    aria-label={t("waiting.removeLabel", { name: library.name })}
                    disabled={busy}
                    data-kubai-trigger
                    onClick={() => void forget(restore, library)}
                  >
                    <ListX size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
                  </button>
                </Tip>
              </div>
            </li>
          ))}
        </ul>
      </section>
    );

  return rows.map(({ restore, library }) => (
    <WaitingRow
      key={library.id}
      library={library}
      busy={busy}
      onJoin={() => void join(restore)}
      onForget={() => void forget(restore, library)}
    />
  ));
}

function WaitingRow({
  library,
  busy,
  onJoin,
  onForget,
}: {
  library: UnregisteredLibrary;
  busy: boolean;
  onJoin: () => void;
  onForget: () => void;
}) {
  const { t } = useTranslation(["library", "backup"]);
  const name = t("backup:waiting.name", { name: library.name });
  const actions = t("scope.libraryActions", { name: library.name });
  const items = (
    <>
      <MenuItem icon={<ListPlus size={14} trigger="parent" strokeWidth={1.75} />} disabled={busy} onClick={onJoin}>
        {t("backup:file.addToList")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<ListX size={14} trigger="parent" strokeWidth={1.75} />} disabled={busy} onClick={onForget}>
        {t("libraryMenu.remove")}
      </MenuItem>
    </>
  );
  return (
    <section className="workspace-provider lib-group" aria-label={name} data-offline="true">
      <ContextMenu.Root>
        <Tip
          label={`${t("backup:waiting.kept", { root: library.root })}\n${t("backup:waiting.why", { reason: describeCommandError(library.reason) })}`}
        >
          <ContextMenu.Trigger render={<div className="workspace-provider-root lib-head" />}>
            <span className="workspace-expand" aria-hidden="true" />
            <button type="button" className="sidebar-item lib-head-name is-off" disabled aria-label={name}>
              <Name className="sidebar-label k-label">{library.name}</Name>
              <span className="lib-warn is-off" aria-hidden="true">
                <WarnIcon />
              </span>
            </button>
            {/* 就在图库列表里，写“加入”就够，窄侧栏里多留一点给名字。 */}
            <button
              type="button"
              className="offline-retry"
              aria-label={t("backup:waiting.joinLabel", { name: library.name })}
              disabled={busy}
              onClick={onJoin}
            >
              <span className="k-label">{t("backup:waiting.join")}</span>
            </button>
            <Menu.Root modal={false}>
              <Tip label={t("scope.libraryActionsTitle")}>
                <Menu.Trigger className="k-icon-btn lib-more" aria-label={actions} data-kubai-trigger>
                  <MoreHorizontal size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
                </Menu.Trigger>
              </Tip>
              <MenuPopup width={200} label={actions}>
                {items}
              </MenuPopup>
            </Menu.Root>
          </ContextMenu.Trigger>
        </Tip>
        <MenuPopup width={200} label={actions}>
          {items}
        </MenuPopup>
      </ContextMenu.Root>
    </section>
  );
}
