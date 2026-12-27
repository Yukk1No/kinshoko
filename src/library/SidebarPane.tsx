import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { FolderNode } from "../bindings/FolderNode";
import type { Sidebar } from "../bindings/Sidebar";
import { i18n } from "../i18n";
import { createFolder, deleteFolder, editImages, moveFolder, renameFolder, restoreFolder } from "../ipc";
import { DRAG_IMAGE_SOURCES, DRAG_IMAGES } from "../wall/Wall";
import { acceptsFrozen, dropFrozen, useFrozenOwner } from "../workspace/frozenConsumers";
import { useCanActOnSelection } from "../wall/SelectionActionGate";
import { Inbox } from "kubai-icons-react/line";
import { FluidList, FluidRow } from "../ui/FluidList";
import { useToast } from "../ui/Toast";
import { useFolded } from "./useFolded";
import { useSpringFolders } from "./useSpringFolders";
import { armFolderDrag, type FolderDragHost } from "./folderDrag";
import { moveAndSettle, placesNow } from "./folderDragMotion";
import { keyMove, LAST, locate, placeAfter, type FolderMove, type MixedNode } from "./folderMove";
import { FolderRow } from "./FolderRow";
import { SidebarNameInput } from "./SidebarNameInput";
import { ancestors, branchIds, useSmartFolderTree, useSmartRows } from "./smartFolderTree";
import { SmartFolderRow } from "./SmartFolderRow";
import { keymapRegistry } from "../keymap/registry";

export { LAST };

type Props = {
  directory: Sidebar;
  unassigned?: number;
  descendantCounts?: { [id: string]: number | undefined };
  includeDescendants?: boolean;
  /** 目录导航的无障碍名称里用的图库名。 */
  libraryName: string;
  libraryId: string;
  /** 这个图库里正在看的范围；scopeSelected 为假时（看的是别处）不标当前行。 */
  scope: BrowseScope;
  scopeSelected: boolean;
  onScope: (scope: BrowseScope) => void;
  onError: (error: unknown) => void;
  /** 正在看这个图库里的哪个智能文件夹。 */
  currentSmart?: string | null;
  /** 正在新建文件夹（由图库标题的 ⋯ 菜单发起）：新文件夹放在 parentForNew 下，null 为顶层。 */
  creating: boolean;
  parentForNew: string | null;
  onCreatingDone: () => void;
};

const same = (a: BrowseScope, b: BrowseScope) =>
  (a.kind === b.kind || [a.kind, b.kind].every((kind) => kind === "folder" || kind === "folderTree")) &&
  ((a.kind !== "folder" && a.kind !== "folderTree") ||
    ((b.kind === "folder" || b.kind === "folderTree") && a.id === b.id));

/** 放进某个图库文件夹的图：图片墙按图库给出每张图的来源，只取它在这个库里的来源（#112）。 */
export function droppedImages(e: DragEvent, libraryId: string): string[] {
  const sources = e.dataTransfer.getData(DRAG_IMAGE_SOURCES);
  return sources
    ? ((JSON.parse(sources) as Record<string, string[] | undefined>)[libraryId] ?? [])
    : (JSON.parse(e.dataTransfer.getData(DRAG_IMAGES) || "[]") as string[]);
}

/** 普通多选拖来的图里，在这个图库没有可用来源的张数；一个图库里同一张图只有一份，所以两边直接相减。 */
function skippedImages(e: DragEvent, images: string[]): number {
  if (!e.dataTransfer.getData(DRAG_IMAGE_SOURCES)) return 0;
  const dragged = JSON.parse(e.dataTransfer.getData(DRAG_IMAGES) || "[]") as string[];
  return Math.max(0, dragged.length - images.length);
}

/** 图片墙上的图拖过来（文件夹自己的拖动用指针事件，见 folderDrag.ts）。 */
export const acceptsDrag = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_IMAGES) || acceptsFrozen(e);

/**
 * 一个图库在侧栏里展开后的内容（方案 D）：未归类与文件夹树，计数只算可见的图。
 * 智能文件夹在同一棵树里，每一层接在普通文件夹后面（smartFolderTree.tsx，#1184）。
 * 双击或 F2 改名；拖动文件夹排顺序或放进另一个文件夹（#636，folderDrag.ts），Alt + 方向键同样能挪；把图片墙上选中的图拖到文件夹上放进去。
 * 普通文件夹的一行与右键菜单在 FolderRow。
 */
export function SidebarPane({
  libraryId,
  libraryName,
  scope,
  scopeSelected,
  onScope,
  onError,
  directory,
  unassigned,
  descendantCounts,
  includeDescendants = false,
  currentSmart = null,
  creating,
  parentForNew,
  onCreatingDone,
}: Props) {
  const { t } = useTranslation("library");
  const frozen = useFrozenOwner();
  const canActOnSelection = useCanActOnSelection();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  /** 右键“新建子文件夹”所在的文件夹。 */
  const [creatingUnder, setCreatingUnder] = useState<string | null>(null);
  const toast = useToast();
  const [folded, toggleFold, closing] = useFolded(libraryId);
  const incoming = useSpringFolders(libraryId, folded);
  /** 挪完读给读屏用户听的一句。 */
  const [moved, setMoved] = useState("");
  const smart = useSmartFolderTree({
    ordinary: directory.folders,
    descendants: descendantCounts,
    libraryId,
    onRemoved: (ids) => leaveRemoved([], ids),
    onError,
    announce: setMoved,
    unfold: (id) => {
      if (folded.has(id)) toggleFold(id);
    },
  });
  const { forest, parents } = smart;

  // 只读已经显示出来的范围。收起图库卸载目录后，旧回执不能再导航。
  const atAll = scopeSelected && scope.kind === "all";
  const view = { libraryId, scopeSelected, scope, currentSmart, atAll, onScope, back: smart.back };
  const latestView = useRef<typeof view | null>(null);
  const returnToken = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    latestView.current = view;
    if (!atAll) returnToken.current = null;
    return () => {
      latestView.current = null;
    };
  });

  // 删除确实带走了当前范围才留下撤销入口；中途另选再回到全部也不复位。
  function leaveRemoved(folders: string[], smartIds: string[]): (() => void) | undefined {
    const now = latestView.current;
    if (now?.libraryId !== libraryId) return;
    const { scope, currentSmart } = now;
    const viewedFolder =
      now.scopeSelected && (scope.kind === "folder" || scope.kind === "folderTree") && folders.includes(scope.id);
    const viewedSmart = currentSmart !== null && smartIds.includes(currentSmart);
    if (!viewedFolder && !viewedSmart) return;
    const token = Symbol();
    returnToken.current = token;
    now.onScope({ kind: "all" });
    return () => {
      const here = latestView.current;
      if (returnToken.current !== token || here?.libraryId !== libraryId || !here.atAll) return;
      if (viewedSmart) here.back(currentSmart);
      else here.onScope(scope);
    };
  }

  const run = (p: Promise<unknown>) => p.catch((e) => onError(e));

  /** 新文件夹放在哪里：右键的那个文件夹，或图库标题菜单给出的位置；undefined 为没有在新建。 */
  const newParent = creatingUnder ?? (creating ? parentForNew : undefined);
  const reveal = new Set<string>();
  for (const id of [newParent, smart.reveal]) {
    if (id != null) {
      reveal.add(id);
      for (const parent of ancestors(parents, id)) reveal.add(parent);
    }
  }
  // 创建回执和目录刷新可能先后到达。只跟随最后一次创建，按编号找行，不按名字猜。
  const creation = useRef(0);
  const [newRow, setNewRow] = useState<{ id: string; focus: boolean } | null>(null);
  const created = (name: string | null) => {
    const parent = newParent ?? null;
    setCreatingUnder(null);
    onCreatingDone();
    if (!name) return;
    const request = ++creation.current;
    setNewRow(null);
    const focus = document.activeElement instanceof HTMLInputElement && nav.current?.contains(document.activeElement);
    void createFolder(libraryId, name, parent).then((id) => {
      if (latestView.current?.libraryId === libraryId && request === creation.current)
        setNewRow({ id, focus: !!focus });
    }, onError);
  };
  const newInput = <SidebarNameInput smart={false} label={t("folders.newName")} initial="" onDone={created} />;

  /**
   * 删除文件夹能撤销，所以不先确认：直接删，再给一个带“撤销”的轻提示；撤销用的是删除时返回的内容。
   * 正在看的文件夹（或里面的智能文件夹）随之没了时回到图库的全部；撤销时还停在那里就回到刚才看的那个。
   */
  const removeFolder = (node: MixedNode) => {
    const removed = branchIds(node);
    deleteFolder(libraryId, node.id).then(
      (deleted) => {
        const returnToFolder = leaveRemoved(removed, removed.filter(smart.has));
        smart.removedWith();
        toast.show({
          title: t("deleteFolder.done"),
          description: node.name,
          tone: "success",
          action: {
            kind: "undo",
            onClick: () => {
              restoreFolder(libraryId, deleted).then(
                () => {
                  smart.restored();
                  returnToFolder?.();
                },
                (e) => onError(e),
              );
            },
          },
        });
      },
      (e) => onError(e),
    );
  };

  /** 挪文件夹（拖动或 Alt + 方向键）：放进折起的文件夹时先展开它，挪过去的那一行才看得见。 */
  const moveTo = (folderId: string, to: FolderMove) => {
    const node = locate(directory.folders, folderId)?.siblings.find((n) => n.id === folderId);
    const inside =
      to.parent === null ? null : locate(directory.folders, to.parent)?.siblings.find((n) => n.id === to.parent);
    const place = placeAfter(directory.folders, folderId, to);
    return moveFolder(libraryId, folderId, to.parent, to.position).then(
      () => {
        if (inside && folded.has(inside.id)) toggleFold(inside.id);
        if (node)
          setMoved(
            inside
              ? t("folders.movedInto", { name: node.name, parent: inside.name, place })
              : t("folders.movedTop", { name: node.name, place }),
          );
      },
      (e: unknown) => {
        onError(e);
        throw e;
      },
    );
  };
  // 拖动跨好几帧，期间目录可能重画：拖动拿到的是这个转接，调用时总用最新的 moveTo。
  const latest = useRef(moveTo);
  latest.current = moveTo;
  const host = useRef<FolderDragHost>({ move: (id, to) => latest.current(id, to) }).current;
  const { nav, host: smartHost, moveKey } = useSmartRows(smart, forest, folded, toggleFold);
  const focusAfterRename = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (renaming !== null) return;
    const id = focusAfterRename.current;
    focusAfterRename.current = null;
    if (id && document.activeElement === document.body) {
      [...(nav.current?.querySelectorAll<HTMLButtonElement>("button[data-folder-id]") ?? [])]
        .find((button) => button.dataset.folderId === id)
        ?.focus({ preventScroll: true });
    }
  }, [renaming, nav]);
  useLayoutEffect(() => {
    if (!newRow || !parents.has(newRow.id)) return;
    const closed = [...ancestors(parents, newRow.id)].filter((id) => folded.has(id));
    if (closed.length) {
      closed.forEach(toggleFold);
      return;
    }
    const row = [...(nav.current?.querySelectorAll<HTMLElement>("button[data-folder-id]") ?? [])].find(
      (button) => button.dataset.folderId === newRow.id,
    );
    if (!row) return;
    if (newRow.focus && document.activeElement === document.body) row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    // 祖先从零高度展开时第一次滚动可能还够不到新行，等每一层长完再对齐。
    const request = creation.current;
    nav.current?.addEventListener(
      "transitionend",
      (event) => {
        if (
          event.propertyName === "height" &&
          event.target instanceof Element &&
          event.target.contains(row) &&
          request === creation.current &&
          !row.closest("[inert]")
        )
          row.scrollIntoView({ block: "nearest" });
      },
      { signal: AbortSignal.timeout(1000) },
    );
    setNewRow(null);
  }, [newRow, parents, folded, toggleFold, nav]);
  const disarm = useRef<() => void>(() => {});
  useEffect(() => () => disarm.current(), []);

  /** Alt + 方向键挪文件夹；只按 Alt 才挪，带别的修饰键或挪不动时也不让按键做别的事。 */
  const folderMoveKey = (node: MixedNode, e: KeyboardEvent<HTMLButtonElement>) => {
    if (!keymapRegistry.matches("sidebar.moveFolder", e.nativeEvent)) return false;
    e.preventDefault();
    const step = e.ctrlKey || e.shiftKey || e.metaKey ? null : keyMove(directory.folders, node.id, e.key);
    const nav = e.currentTarget.closest("nav.sidebar");
    if (step && nav) void moveAndSettle(nav, node.id, () => moveTo(node.id, step), placesNow(nav));
    return true;
  };

  const over = (target: string) => (e: DragEvent) => {
    if (!acceptsDrag(e)) return;
    e.preventDefault();
    setDropTarget(target);
  };

  const showSkipped = (count: number) =>
    toast.show({ title: i18n.t("wall:notice.selectionSkipped", { count }), tone: "success" });

  const drop = (folderId: string) => (e: DragEvent) => {
    e.preventDefault();
    setDropTarget(null);
    if (e.dataTransfer?.types.includes("Files")) return;
    if (!canActOnSelection() || typeof e.dataTransfer?.getData !== "function") return;
    try {
      if (dropFrozen(e, frozen, libraryId, folderId, showSkipped)) return;
      const images = droppedImages(e, libraryId);
      const skipped = skippedImages(e, images);
      const write = images.length
        ? editImages(libraryId, images, [{ kind: "addToFolder", folderId }])
        : Promise.resolve();
      void run(
        write.then(() => {
          if (skipped) showSkipped(skipped);
        }),
      );
    } catch (error) {
      onError(error);
    }
  };

  const count = (node: FolderNode) => (includeDescendants ? (descendantCounts?.[node.id] ?? node.count) : node.count);
  const current = (target: BrowseScope) => (scopeSelected && same(scope, target) ? ("page" as const) : undefined);
  /** 选中的文件夹在这一支里（不含它自己）：沿路的文件夹图标带一点强调色，折起时也一样。 */
  const selected =
    currentSmart ?? (scopeSelected && (scope.kind === "folder" || scope.kind === "folderTree") ? scope.id : null);
  const branch = ancestors(parents, selected);

  // Rows join one fluid-hover list in visible (pre-order) order.
  let row = 0;
  /** `draft`：在这一层末尾新建时的名字框，和新行同一层缩进。 */
  const tree = (
    nodes: MixedNode[],
    depth = 0,
    folding = false,
    parentId: string | null = null,
    draft: ReactNode = null,
  ) => (
    <ul
      role="group"
      className="sidebar-tree"
      style={{ "--depth": depth } as CSSProperties}
      data-closing={folding || undefined}
      inert={folding}
    >
      {nodes.map((node, i) => {
        const parent = node.children.length > 0;
        const childDraft = newParent === node.id ? newInput : null;
        // 要在这一支里新建文件夹时，沿路折起的先展开，名字输入框才看得见。
        // 拖着文件时停在折起的文件夹上，也先展开它。
        const fold = parent && folded.has(node.id) && !reveal.has(node.id) && !incoming.sprung.has(node.id);
        return (
          <li
            key={node.id}
            role="treeitem"
            aria-label={node.name}
            style={{ "--i": Math.min(i, 14) } as CSSProperties}
            aria-expanded={parent ? !fold : undefined}
            data-parent={parent || undefined}
            data-folded={fold || undefined}
            data-branch={branch.has(node.id) || undefined}
          >
            {renaming === node.id ? (
              <SidebarNameInput
                smart={node.smart}
                label={node.smart ? t("smartFolders.name") : t("folders.name")}
                initial={node.name}
                onDone={(name) => {
                  // 键盘结束时输入框仍有焦点。失焦提交则让焦点跟随用户。
                  if (
                    document.activeElement instanceof HTMLInputElement &&
                    nav.current?.contains(document.activeElement)
                  )
                    focusAfterRename.current = node.id;
                  setRenaming(null);
                  if (node.smart) smart.rename(node, name);
                  else if (name && name !== node.name) void run(renameFolder(libraryId, node.id, name));
                }}
              />
            ) : node.smart ? (
              <SmartFolderRow
                tree={smart}
                node={node}
                index={row++}
                depth={depth}
                parentId={parentId}
                parent={parent}
                fold={fold}
                current={node.id === selected}
                onFold={() => toggleFold(node.id)}
                onRename={() => setRenaming(node.id)}
                onPointerDown={(e) => {
                  disarm.current();
                  disarm.current = armFolderDrag(e.currentTarget, e.nativeEvent, smartHost);
                }}
                onMoveKey={(e) => moveKey(node, e)}
              />
            ) : (
              <FolderRow
                node={node}
                index={row++}
                depth={depth}
                parentId={parentId}
                parent={parent}
                fold={fold}
                current={current({ kind: "folder", id: node.id })}
                count={smart.hideZero(node.id) ? null : count(node)}
                drop={dropTarget === node.id}
                files={incoming.into === node.id ? { count: incoming.count, opening: fold && incoming.hovered } : null}
                onOpen={() => onScope({ kind: "folder", id: node.id })}
                onRename={() => setRenaming(node.id)}
                onFold={() => toggleFold(node.id)}
                onMoveKey={(e) => folderMoveKey(node, e)}
                onPointerDown={(e) => {
                  disarm.current();
                  disarm.current = armFolderDrag(e.currentTarget, e.nativeEvent, host);
                }}
                onDragOver={over(node.id)}
                onDragLeave={() => setDropTarget(null)}
                onDrop={drop(node.id)}
                onNewSubfolder={() => {
                  onCreatingDone();
                  setCreatingUnder(node.id);
                }}
                onNewSmartFolder={smart.startNew && (() => smart.startNew?.({ folderId: node.id }))}
                onMoveToTop={() => void run(moveFolder(libraryId, node.id, null, LAST))}
                onDelete={() => removeFolder(node)}
              />
            )}
            {(parent || childDraft) &&
              (!fold || closing.has(node.id)) &&
              tree(node.children, depth + 1, fold, node.id, childDraft)}
          </li>
        );
      })}
      {draft && (
        <li role="none" style={{ "--i": Math.min(nodes.length, 14) } as CSSProperties}>
          {draft}
        </li>
      )}
    </ul>
  );

  return (
    <nav ref={nav} className="sidebar" aria-label={t("folders.treeOf", { name: libraryName })}>
      <FluidList indented>
        {unassigned !== undefined && (
          <FluidRow index={row++}>
            <button
              type="button"
              className="sidebar-item k-row"
              aria-current={current({ kind: "unassigned" })}
              aria-label={t("folders.unassignedCount", { count: unassigned })}
              onClick={() => onScope({ kind: "unassigned" })}
              data-kubai-trigger
            >
              <span className="k-row-icon" aria-hidden="true">
                <Inbox size={15} trigger="parent" strokeWidth={1.75} />
              </span>
              <span className="sidebar-label k-label">{t("folders.unassigned")}</span>
              <span className="sidebar-count k-label">{unassigned}</span>
            </button>
          </FluidRow>
        )}
        <div role="tree" aria-label={t("folders.tree")} className="sidebar-folders">
          {tree(forest)}
          {/* 放在顶层，或要放进的文件夹已不在树里时放在最后。 */}
          {newParent !== undefined && (newParent === null || !parents.has(newParent)) && newInput}
        </div>
      </FluidList>
      <div className="sr-only" role="status">
        {moved}
      </div>
    </nav>
  );
}
