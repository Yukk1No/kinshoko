import { use, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { useReducedMotion } from "../ui/reducedMotion";
import { Name } from "../ui/Name";
import { ChevronDown, ChevronRight, MoreHorizontal } from "kubai-icons-react/line";
import { ContextMenu } from "@base-ui/react/context-menu";
import { useTranslation } from "react-i18next";
import { Menu, MenuPopup } from "../ui/Menu";
import { WarnIcon } from "../ui/WarnIcon";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import { describeCommandError, libraryFormatIssue } from "../ipc/commandError";
import { useLibraryMaintenance } from "./LibraryMaintenance";
import { SidebarPane } from "./SidebarPane";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { LibraryMenuItems } from "./WorkspacePaneRows";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import { Tip } from "../ui/Tip";
import { NameInput } from "../ui/NameInput";
import { renameLibrary } from "../ipc";
import { SMART_FOLDERS_VISIBLE } from "../state/smartFolders";
import { SmartFolderContext } from "../workspace/useSmartFolders";

// 侧栏里的一个图库区段（标题、右键菜单、目录树），原样从 WorkspacePane.tsx 移出。

type Props = {
  provider: WorkspaceDirectory;
  scope: WorkspaceScope;
  openIds: Set<string>;
  sprung: string | null;
  setSprung: (id: string | null) => void;
  toggle: (id: string, open: boolean) => void;
  creatingIn: string | null;
  setCreatingIn: (id: string | null) => void;
  descendants: boolean;
  springHandlers: (
    id: string,
    closed: boolean,
  ) => { onDragEnter: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void; onDragLeave: () => void };
  reveal: (libraryId: string) => void;
  exportLibrary: (libraryId: string, name: string) => void;
  remove: (registration: LibraryRegistration) => void;
  onScope: (scope: WorkspaceScope) => void;
  onRecheck?: () => void;
  onError: (error: unknown) => void;
};

export function ProviderSection({
  provider,
  scope,
  openIds,
  sprung,
  setSprung,
  toggle,
  creatingIn,
  setCreatingIn,
  descendants,
  springHandlers,
  reveal,
  exportLibrary,
  remove,
  onScope,
  onRecheck,
  onError,
}: Props) {
  const { t } = useTranslation("library");
  const {
    registration: { library, unavailable: offline },
    sidebar,
    unassigned,
    descendants: counts,
  } = provider;
  const unavailable = offline ? describeCommandError(offline) : null;
  const format = libraryFormatIssue(offline);
  const maintenance = useLibraryMaintenance();
  const upgrade = format === "upgrade" && maintenance ? () => maintenance.upgrade([library]) : undefined;
  const available = !unavailable && Boolean(sidebar);
  const smart = use(SmartFolderContext);
  // 建好智能文件夹后要滚到新的一行：托盘先展开，之后留着展开。
  const revealing = smart?.reveal?.libraryId === library.id;
  const expanded = available && (openIds.has(library.id) || sprung === library.id || revealing);
  useEffect(() => {
    if (revealing && !openIds.has(library.id)) toggle(library.id, true);
  }, [revealing, openIds, library.id, toggle]);
  const folding = useFoldingTray(expanded);
  // 图库改名与文件夹相同：菜单、双击或 F2 把标题换成名字框；只改显示的名字，图库文件夹不动。
  const [renaming, setRenaming] = useState(false);
  const titleButton = useRef<HTMLButtonElement>(null);
  const focusAfterRename = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (renaming) return;
    if (focusAfterRename.current === library.id && document.activeElement === document.body)
      titleButton.current?.focus({ preventScroll: true });
    focusAfterRename.current = null;
  }, [renaming, library.id]);
  const rename = (name: string | null) => {
    if (document.activeElement instanceof HTMLInputElement) focusAfterRename.current = library.id;
    setRenaming(false);
    if (name && name !== library.name) renameLibrary(library.id, name).catch(onError);
  };
  const selectedRoot = scope.kind === "library" && scope.libraryId === library.id;
  const parentForNew =
    selectedRoot && (scope.scope.kind === "folder" || scope.scope.kind === "folderTree") ? scope.scope.id : null;
  const libraryItems = (
    <LibraryMenuItems
      provider={provider}
      onNewFolder={() => {
        toggle(library.id, true);
        setCreatingIn(library.id);
      }}
      onNewSmartFolder={SMART_FOLDERS_VISIBLE && smart ? () => smart.startNew(library.id) : undefined}
      onRename={() => setRenaming(true)}
      onReveal={() => reveal(library.id)}
      onExport={() => exportLibrary(library.id, library.name)}
      onRecheck={format ? undefined : onRecheck}
      onUpgrade={upgrade}
      onMove={available && maintenance ? () => maintenance.move(library) : undefined}
      onRemove={() => remove(provider.registration)}
    />
  );
  return (
    <section
      key={library.id}
      className="workspace-provider lib-group"
      data-library-id={library.id}
      data-offline={unavailable ? "true" : undefined}
      {...springHandlers(library.id, available && !expanded)}
    >
      {renaming && available ? (
        // 改名时整行只剩名字框（菜单随之卸下），菜单关闭时交还焦点不会把名字框弄丢。
        <div className="workspace-provider-root lib-head">
          <span className="workspace-expand" aria-hidden="true" />
          <NameInput label={t("scope.libraryName")} initial={library.name} onDone={rename} />
        </div>
      ) : (
        <ContextMenu.Root>
          {/* 图库标题的右键菜单与 ⋯ 同一组菜单项；未连接时名称按钮禁用（不接收指针），右键落在这一行上。 */}
          <Tip label={format ? `${library.root}\n${unavailable}` : (unavailable ?? undefined)}>
            <ContextMenu.Trigger render={<div className="workspace-provider-root lib-head" />}>
              {available ? (
                <button
                  type="button"
                  className="workspace-expand"
                  aria-label={
                    expanded ? t("scope.collapse", { name: library.name }) : t("scope.expand", { name: library.name })
                  }
                  aria-expanded={expanded}
                  onClick={() => {
                    if (sprung === library.id) setSprung(null);
                    toggle(library.id, !expanded);
                  }}
                  data-kubai-trigger
                >
                  {expanded ? (
                    <ChevronDown size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
                  ) : (
                    <ChevronRight size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
                  )}
                </button>
              ) : (
                <span className="workspace-expand" aria-hidden="true" />
              )}
              <Tip label={unavailable ? undefined : library.root} align="start">
                <button
                  type="button"
                  ref={titleButton}
                  className={`sidebar-item lib-head-name${unavailable ? " is-off" : ""}`}
                  disabled={!available}
                  aria-label={
                    format
                      ? `${library.name} ${unavailable}`
                      : unavailable
                        ? t("scope.libraryOffline", { name: library.name })
                        : sidebar
                          ? t("scope.libraryCount", { name: library.name, count: sidebar.all })
                          : t("scope.libraryCountLoading", { name: library.name })
                  }
                  aria-current={selectedRoot && scope.scope.kind === "all" ? "page" : undefined}
                  onClick={() => onScope({ kind: "library", libraryId: library.id, scope: { kind: "all" } })}
                  onDoubleClick={() => setRenaming(true)}
                  onKeyDown={(e) => {
                    if (e.key === "F2") {
                      e.preventDefault();
                      setRenaming(true);
                    }
                  }}
                >
                  <Name className="sidebar-label k-label">{library.name}</Name>
                  {unavailable ? (
                    <span className="lib-warn is-off" aria-hidden="true">
                      <WarnIcon />
                    </span>
                  ) : (
                    <span className="sidebar-count k-label">{sidebar?.all ?? "…"}</span>
                  )}
                </button>
              </Tip>
              {upgrade && (
                <button
                  type="button"
                  className="offline-retry"
                  aria-label={t("maintenance.upgradeLabel", { name: library.name })}
                  onClick={upgrade}
                >
                  <span className="k-label">{t("maintenance.upgradeAction")}</span>
                </button>
              )}
              {format === "update" && <span className="k-list-meta lib-update">{t("maintenance.update")}</span>}
              {unavailable && !format && onRecheck && (
                <button type="button" className="offline-retry" onClick={onRecheck}>
                  <span className="k-label">{t("scope.reconnect")}</span>
                </button>
              )}
              <Menu.Root modal={false}>
                <Tip label={t("scope.libraryActionsTitle")}>
                  <Menu.Trigger
                    className="k-icon-btn lib-more"
                    aria-label={t("scope.libraryActions", { name: library.name })}
                    data-kubai-trigger
                  >
                    <MoreHorizontal size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
                  </Menu.Trigger>
                </Tip>
                <MenuPopup width={200} label={t("scope.libraryActions", { name: library.name })}>
                  {libraryItems}
                </MenuPopup>
              </Menu.Root>
            </ContextMenu.Trigger>
          </Tip>
          <MenuPopup width={200} label={t("scope.libraryActions", { name: library.name })}>
            {libraryItems}
          </MenuPopup>
        </ContextMenu.Root>
      )}
      {(expanded || folding) && sidebar && (
        <div className="lib-fold" data-closing={folding || undefined} inert={folding}>
          <SidebarPane
            directory={sidebar}
            unassigned={unassigned}
            descendantCounts={counts}
            includeDescendants={descendants}
            libraryName={library.name}
            libraryId={library.id}
            scopeSelected={selectedRoot}
            scope={selectedRoot ? scope.scope : { kind: "all" }}
            currentSmart={scope.kind === "smartFolder" && scope.libraryId === library.id ? scope.id : null}
            creating={creatingIn === library.id}
            parentForNew={parentForNew}
            onCreatingDone={() => setCreatingIn(null)}
            onScope={(next) =>
              onScope({
                kind: "library",
                libraryId: library.id,
                scope:
                  next.kind === "folder" || next.kind === "folderTree"
                    ? { kind: descendants ? "folderTree" : "folder", id: next.id }
                    : next,
              })
            }
            onError={onError}
          />
        </div>
      )}
    </section>
  );
}

/** 托盘收起要多久：比 --t-slow（260 ms）略长，收起动画放完再拿掉。 */
const FOLD_MS = 300;

/**
 * 图库托盘的展开、收起（#608）：展开时托盘从 0 高长到原高（CSS 的 @starting-style 与 interpolate-size），
 * 收起时先留着、缩回 0 高再拿掉；返回 true 表示正在收起。减少动态效果时直接拿掉。
 */
function useFoldingTray(expanded: boolean) {
  const reduced = useReducedMotion();
  const [was, setWas] = useState(expanded);
  const [folding, setFolding] = useState(false);
  if (was !== expanded) {
    setWas(expanded);
    setFolding(!expanded && !reduced);
  }
  useEffect(() => {
    if (!folding) return;
    const timer = setTimeout(() => setFolding(false), FOLD_MS);
    return () => clearTimeout(timer);
  }, [folding]);
  return folding;
}
