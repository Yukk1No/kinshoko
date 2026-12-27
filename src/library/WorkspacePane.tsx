import { isTrashScope } from "../library/trashScope";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useIndicatorSlide } from "./useIndicatorSlide";
import { Images } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { FluidList, FluidRow } from "../ui/FluidList";
import { TrashControls } from "./TrashControls";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import { errorText, libraryFormatIssue } from "../ipc/commandError";
import { isLensChanged, revealLibrary, unregisterLibrary } from "../ipc";
import {
  invalidateWorkspaceDirectories,
  providersInRegistrationOrder,
  useWorkspaceDirectories,
} from "./workspaceDirectoriesMirror";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { acceptsFiles, SPRING_OPEN_MS, useAcceptsFiles } from "./fileDrag";
import { acceptsDrag } from "./SidebarPane";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { ProviderSection } from "./WorkspaceProviderSection";
import { useSmartFolderName } from "./smartFolderTree";
import { folderPath } from "./WorkspacePaneRows";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import { ScrollArea } from "../ui/ScrollArea";
import { useToast } from "../ui/Toast";
import { offerUndoRemoval } from "./undoRemoval";
import { WaitingLibraries } from "./WaitingLibraries";
import { ShareExportDialog } from "./ShareExportDialog";
// 来源整理拆到 WorkspaceSources.tsx；从这里导入的调用方照旧可用。
export { WorkspaceSources } from "./WorkspaceSources";

/**
 * 侧栏（方案 D，#113；design/ui-system/window-frame-and-sidebar.md 侧栏布局）：顶部固定“全部图片”与跨库合计；中间是
 * Finder 式的图库分组，选中哪个图库内的范围就只展开哪个，选“全部图片”时全部折起，箭头可临时多展开；
 * 拖动图片、文件夹或窗口外的文件悬停在折起的图库上约 0.6 秒自动展开，放下或离开后恢复。每个已连接图库的目录都能
 * 直接整理（ADR-0008）；未连接的图库只占一行并可就地重新连接。底部固定全局回收站。
 */
export function WorkspacePane({
  status,
  scope,
  onScope,
  safeMode,
  reloadKey,
  onError,
  onMessage,
  onRecheck,
  onRemoved,
  onRestore,
  children,
}: {
  status: WorkspaceStatus | null;
  scope: WorkspaceScope;
  onScope: (scope: WorkspaceScope) => void;
  safeMode: boolean;
  reloadKey: number;
  onError: (error: unknown) => void;
  onMessage?: (message: string) => void;
  /** 重新检查未连接的图库（移动盘接回后）。 */
  onRecheck?: () => void;
  /** 图库标题菜单“从列表移除”完成后（取消登记，文件不删）。 */
  onRemoved?: (libraryId: string) => void;
  /** 移除后点“撤销”：按原位置重新登记。 */
  onRestore?: (root: string) => Promise<void>;
  children?: ReactNode;
}) {
  // 代次（登记了哪些图库、各自是否可用、安全模式）变了，旧目录在新结果到达前就不再显示。内容变化
  // （status.revision 随每次进库前进，导入期间约每 1.5 秒一次）与单纯重读（reloadKey，每次列表过期加一）
  // 只重读：沿用上一份目录直到新结果到达，资料库行不因计数刷新整行变成不可用（#121）。
  const generation = JSON.stringify([status?.libraries, safeMode]);
  const directories = useWorkspaceDirectories(safeMode, true, [reloadKey]);
  const [loaded, setLoaded] = useState<{ generation: string; forest: WorkspaceDirectories } | null>(null);
  const delivered = useRef<WorkspaceDirectories | null | undefined>(undefined);
  // 登记的图库或其可用性变了要重读目录；状态第一次读到只是采用，那之前读到的目录记到这一代，不重读。
  // “第一次不算”是重读信号表达不了的，所以这一条留在这里比较前后。
  const requested = useRef({ generation, safeMode, statusKnown: status !== null });
  useEffect(() => {
    const before = requested.current;
    const statusKnown = status !== null;
    requested.current = { generation, safeMode, statusKnown };
    if (!before.statusKnown && statusKnown) {
      if (directories.value) setLoaded({ generation, forest: directories.value });
      return;
    }
    if (before.safeMode === safeMode && before.generation !== generation) invalidateWorkspaceDirectories(safeMode);
  }, [generation, safeMode, status, directories.value]);
  useEffect(() => {
    if (directories.value === delivered.current) return;
    delivered.current = directories.value;
    if (directories.value) setLoaded({ generation, forest: directories.value });
  }, [generation, directories.value]);
  // 选文件夹总是连同子文件夹一起看（#608 取消了“含子文件夹”开关）。
  const descendants = true;
  useMirrorErrorReport(directories.error, onError, isLensChanged);

  // 展开规则：选中某库内的范围时只展开该库，选“全部图片”时全部折起；所选图库变了才重置，
  // 期间点箭头的临时展开保留。在渲染中比较而不用 effect，换库的这一帧就不闪出旧的展开。
  const selectedLibrary = !isTrashScope(scope) && "libraryId" in scope ? scope.libraryId : null;
  const [opened, setOpened] = useState(() => ({
    for: selectedLibrary,
    ids: new Set(selectedLibrary ? [selectedLibrary] : []),
  }));
  let openIds = opened.ids;
  if (opened.for !== selectedLibrary) {
    openIds = new Set(selectedLibrary ? [selectedLibrary] : []);
    setOpened({ for: selectedLibrary, ids: openIds });
  }
  const toggle = (id: string, open: boolean) =>
    setOpened((previous) => {
      const ids = new Set(previous.ids);
      if (open) ids.add(id);
      else ids.delete(id);
      return { ...previous, ids };
    });

  // 弹簧加载：拖动悬停在折起的图库上 SPRING_OPEN_MS 后临时展开；离开该图库、放下或拖动结束时收回。
  // 进出用计数而不用 relatedTarget：子元素之间移动时 dragenter 先于 dragleave。
  const [sprung, setSprung] = useState<string | null>(null);
  const spring = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const depth = useRef(new Map<string, number>());
  const stopSpring = () => {
    if (spring.current) clearTimeout(spring.current.timer);
    spring.current = null;
  };
  // 窗口外的文件拖动不发 dragend，按 Esc 取消也不发 drop，由它不再能放下来收回。
  const filesOver = useAcceptsFiles();
  useEffect(() => {
    const end = () => {
      if (spring.current) clearTimeout(spring.current.timer);
      spring.current = null;
      depth.current.clear();
      setSprung(null);
    };
    if (!filesOver) end();
    window.addEventListener("drop", end);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("drop", end);
      window.removeEventListener("dragend", end);
      if (spring.current) clearTimeout(spring.current.timer);
      spring.current = null;
    };
  }, [filesOver]);

  const { t } = useTranslation("library");
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [exporting, setExporting] = useState<{ libraryId: string; name: string } | null>(null);
  const reveal = (libraryId: string) => {
    revealLibrary(libraryId).catch((e) => onMessage?.(t("scope.revealFailed", { error: errorText(e) })));
  };
  // 移除完成时按那时的范围判断：正浏览这个图库（任一范围）就回到“全部图片”（同时清掉选择），
  // 不再向已取消登记的图库请求浏览。
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const toast = useToast();
  const remove = ({ library, unavailable }: LibraryRegistration) => {
    unregisterLibrary(library.id).then(
      () => {
        const current = latestScope.current;
        if ("libraryId" in current && current.libraryId === library.id) onScope({ kind: "all" });
        onRemoved?.(library.id);
        if (!unavailable && onRestore) offerUndoRemoval(toast, library, onRestore, (message) => onMessage?.(message));
      },
      (e) => onError(e),
    );
  };
  // A changed safety/provider generation hides old controls before a new delivery can complete.
  const forest = loaded?.generation === generation ? loaded.forest : null;
  const providers = forest
    ? providersInRegistrationOrder(forest)
    : (status?.libraries.map((registration) => ({ registration, sidebar: null, unassigned: 0, descendants: {} })) ??
      []);
  const connected = providers.filter((p) => !p.registration.unavailable && p.sidebar);
  const selected = providers.find((p) => p.registration.library.id === selectedLibrary);
  const smartName = useSmartFolderName(scope);
  const format = libraryFormatIssue(selected?.registration.unavailable);
  const unavailablePlace =
    format === "upgrade"
      ? t("maintenance.pending")
      : format === "update"
        ? t("maintenance.update")
        : t("scope.offline");
  const local = scope.kind === "library" ? scope.scope : null;
  const isFolder = local?.kind === "folder" || local?.kind === "folderTree";
  const path = isFolder && selected?.sidebar ? folderPath(selected.sidebar.folders, local.id) : null;
  const range = isTrashScope(scope)
    ? t("scope.trash")
    : scope.kind === "all"
      ? t("scope.allLibraries")
      : selected
        ? t("scope.path", {
            library: selected.registration.library.name,
            place: selected.registration.unavailable
              ? unavailablePlace
              : scope.kind === "smartFolder"
                ? (smartName ?? t("scope.loadingFolders"))
                : isFolder
                  ? (path?.join(" / ") ?? (forest ? t("scope.folderGone") : t("scope.loadingFolders")))
                  : local?.kind === "unassigned"
                    ? t("scope.unassigned")
                    : t("scope.allImages"),
          })
        : forest
          ? t("scope.libraryGone")
          : t("scope.loadingLibraries");
  const total = forest && connected.length ? connected.reduce((sum, p) => sum + (p.sidebar?.all ?? 0), 0) : undefined;

  const enterLibrary = (id: string, closed: boolean) => {
    depth.current.set(id, (depth.current.get(id) ?? 0) + 1);
    if (!closed || spring.current?.id === id) return;
    stopSpring();
    spring.current = {
      id,
      timer: setTimeout(() => {
        spring.current = null;
        setSprung(id);
      }, SPRING_OPEN_MS),
    };
  };
  const springHandlers = (id: string, closed: boolean) => ({
    onDragEnter: (e: DragEvent) => {
      if (acceptsDrag(e) || (acceptsFiles() && e.dataTransfer.types.includes("Files"))) enterLibrary(id, closed);
    },
    onDragOver: (e: DragEvent) => {
      // 直接从窗口外进入图库时，第一次 dragenter 早于导入栏确认接收。只补记这一次。
      if (!depth.current.has(id) && acceptsFiles() && e.dataTransfer.types.includes("Files")) enterLibrary(id, closed);
    },
    onDragLeave: () => {
      const left = (depth.current.get(id) ?? 1) - 1;
      if (left > 0) {
        depth.current.set(id, left);
        return;
      }
      depth.current.delete(id);
      if (spring.current?.id === id) stopSpring();
      setSprung((current) => (current === id ? null : current));
    },
  });

  const paneRef = useRef<HTMLElement>(null);
  useIndicatorSlide(paneRef);
  return (
    <nav ref={paneRef} className="workspace-scope side-bands" aria-label={t("scope.label")}>
      <div className="workspace-current-scope sr-only" role="status">
        {t("scope.current", { range })}
      </div>
      <div className="side-top">
        <FluidList>
          <FluidRow index={0}>
            <button
              type="button"
              className="sidebar-item k-row"
              aria-current={scope.kind === "all" ? "page" : undefined}
              aria-label={total === undefined ? t("scope.allImages") : t("scope.allImagesCount", { count: total })}
              onClick={() => onScope({ kind: "all" })}
              data-kubai-trigger
            >
              <span className="k-row-icon" aria-hidden="true">
                <Images size={15} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="sidebar-label k-label">{t("scope.allImages")}</span>
              <span className="sidebar-count k-label">{total ?? ""}</span>
            </button>
          </FluidRow>
        </FluidList>
      </div>
      <ScrollArea className="side-scroll-area">
        <div className="side-scroll">
          {providers.map((provider) => {
            return (
              <ProviderSection
                key={provider.registration.library.id}
                provider={provider}
                scope={scope}
                openIds={openIds}
                sprung={sprung}
                setSprung={setSprung}
                toggle={toggle}
                creatingIn={creatingIn}
                setCreatingIn={setCreatingIn}
                descendants={descendants}
                springHandlers={springHandlers}
                reveal={reveal}
                exportLibrary={(libraryId, name) => setExporting({ libraryId, name })}
                remove={remove}
                onScope={onScope}
                onRecheck={onRecheck}
                onError={onError}
              />
            );
          })}
          <WaitingLibraries onError={onError} />
          {children}
        </div>
      </ScrollArea>
      <TrashControls
        connected={connected}
        offline={providers.filter((p) => p.registration.unavailable).length}
        scope={scope}
        onScope={onScope}
        safeMode={safeMode}
        generation={generation}
        revision={JSON.stringify([status?.revision, forest?.status.revision])}
        onMessage={onMessage}
        loaded={!!forest}
      />
      {exporting && (
        <ShareExportDialog
          libraryId={exporting.libraryId}
          libraryName={exporting.name}
          onClose={() => setExporting(null)}
          onDone={(message) => {
            setExporting(null);
            // onMessage 是出错的提示通道；导出成功用成功提示。
            toast.show({ title: message, tone: "success" });
          }}
        />
      )}
    </nav>
  );
}
