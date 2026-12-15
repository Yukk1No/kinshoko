// 侧栏里的智能文件夹（docs/design/smart-folders.md 第 5 节，#1184）：与普通文件夹同一棵树，每一层普通文件夹在前、智能文件夹在后。
// 这里读智能文件夹、张数与 Eagle 报告，画智能文件夹的一行，处理改名、挪动、删除；树怎么排、怎么拖在 SidebarPane 与 folderDrag。
import { use, useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { FolderSearch, FolderUp, FolderX, Pencil, SearchCheck } from "kubai-icons-react/line";
import type { FolderNode } from "../bindings/FolderNode";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { deleteSmartFolder, moveSmartFolder, renameSmartFolder, restoreSmartFolder } from "../ipc/smartFolders";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { isLensChanged } from "../ipc";
import { eagleSmartFolderReportsMirror, isIncomplete, reconvertEagleSmartFolders } from "../state/eagleSmartFolders";
import {
  refreshSmartFolders,
  smartFolderCountsKey,
  smartFolderCountsMirror,
  smartFoldersMirror,
  SMART_FOLDERS_VISIBLE,
} from "../state/smartFolders";
import { FluidRow } from "../ui/FluidList";
import { MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { Name } from "../ui/Name";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";
import { WarnIcon } from "../ui/WarnIcon";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import { SmartFolderContext } from "../workspace/useSmartFolders";
import { keymapRegistry } from "../keymap/registry";
import type { FolderDragHost } from "./folderDrag";
import { SidebarNameInput } from "./SidebarNameInput";
import { SmartFolderQuery } from "./SmartFolderQuery";
import { moveAndSettle, placesNow } from "./folderDragMotion";
import { LAST, locate, placeAfter, smartKeyMove, type FolderMove, type MixedNode } from "./folderMove";

/** 一支里所有的 id（含它自己）。 */
export const branchIds = (node: MixedNode): string[] => [node.id, ...node.children.flatMap(branchIds)];

/**
 * 一个图库的智能文件夹。挡板关着时什么都不读，`at` 总是空的，侧栏和以前一样。
 * `announce` 是挪完读给读屏用户的那一句；`unfold` 展开挪进去的那一行。
 */
export function useSmartFolderTree({
  libraryId,
  current,
  onLeave,
  stillLeft,
  onError,
  announce,
  unfold,
}: {
  libraryId: string;
  /** 正在看这个图库里的哪个智能文件夹。 */
  current: string | null;
  /** 正在看的智能文件夹没了：回到这个图库的全部。 */
  onLeave: () => void;
  /** 还停在 `onLeave` 去的地方：撤销删除时据此回到刚才看的那个。 */
  stillLeft: () => boolean;
  onError: (error: unknown) => void;
  announce: (text: string) => void;
  unfold: (id: string) => void;
}) {
  const { t, i18n } = useTranslation("library");
  const actions = use(SmartFolderContext);
  const toast = useToast();
  const on = SMART_FOLDERS_VISIBLE && actions !== null;
  // 挡板关着时连安全模式也不读：侧栏的读取和以前一样。
  const safeMode = useBackendMirror(safeModeMirror, SAFE_MODE_KEY, on).value;
  const list = useBackendMirror(smartFoldersMirror, libraryId, on);
  const counts = useBackendMirror(
    smartFolderCountsMirror,
    smartFolderCountsKey(libraryId, actions?.safe ?? true, safeMode?.generation ?? 0, i18n.language),
    on && safeMode !== null,
  );
  // 从 Eagle 转换来、条件不全的智能文件夹（第 7 节）；读不出时主窗口的报告记日志，这里不另报。
  const eagle = useBackendMirror(eagleSmartFolderReportsMirror, libraryId, on);
  useMirrorErrorReport(list.error, onError);
  useMirrorErrorReport(counts.error, onError, isLensChanged);
  const folders = on ? (list.value ?? []) : [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const countOf = new Map(counts.value?.map((c) => [c.id, c.count]));
  const incomplete = new Set(eagle.value?.filter(isIncomplete).map((r) => r.smartFolderId));
  const deletedInEagle = new Set(eagle.value?.filter((r) => r.sourceDeleted).map((r) => r.smartFolderId));

  const under = (parent: string | null, folder: string | null): MixedNode[] =>
    folders
      .filter((f) => f.parentId === parent && (parent !== null || f.folderId === folder))
      .sort((a, b) => a.ord - b.ord)
      .map((f) => ({ id: f.id, name: f.name, count: 0, smart: true, children: under(f.id, null) }));

  const draft = actions?.draft?.libraryId === libraryId ? actions.draft : null;
  const reveal = actions?.reveal?.libraryId === libraryId ? actions.reveal.id : null;
  const latest = useRef(current);
  latest.current = current;

  // 改名、删除、挪动后 Eagle 转换报告也跟着重读（名称、还在不在）。
  const refresh = () => {
    refreshSmartFolders(libraryId);
    reconvertEagleSmartFolders(libraryId);
  };
  const run = (p: Promise<unknown>) => p.then(refresh, onError);
  /** 删掉了这些智能文件夹（自己删的，或随普通文件夹一起删的）：编辑放下，正在看的没了就回到图库的全部。 */
  const gone = (ids: string[]) => {
    actions?.forget(libraryId, ids);
    if (latest.current !== null && ids.includes(latest.current)) onLeave();
  };

  /** 撤销删除后回到刚才看的那个：画师还停在删掉时回到的图库的全部才回，查找框照旧。 */
  const back = (id: string) => {
    if (stillLeft()) actions?.back(libraryId, id);
  };

  const remove = (node: MixedNode) => {
    const removed = branchIds(node);
    deleteSmartFolder(libraryId, node.id).then((deleted) => {
      const viewed = latest.current !== null && removed.includes(latest.current) ? latest.current : null;
      refresh();
      gone(removed);
      const undo = () =>
        restoreSmartFolder(libraryId, deleted).then(() => {
          refresh();
          if (viewed) back(viewed);
        }, onError);
      toast.show({
        title: t("smartFolders.deleted"),
        description: node.name,
        tone: "success",
        action: { label: t("deleteFolder.undo"), onClick: () => void undo() },
      });
    }, onError);
  };

  /** 挪到 to：上级是智能文件夹就成为它的下级，是普通文件夹就放进这个文件夹，两样不同时给。 */
  const move = (forest: MixedNode[], id: string, to: FolderMove) => {
    const node = byId.get(id);
    const inside = to.parent === null ? undefined : locate(forest, to.parent)?.siblings.find((n) => n.id === to.parent);
    const intoSmart = to.parent !== null && byId.has(to.parent);
    const place = placeAfter(forest, id, to, (n) => (n as MixedNode).smart);
    return moveSmartFolder(libraryId, id, intoSmart ? to.parent : null, to.position, intoSmart ? null : to.parent).then(
      () => {
        refresh();
        if (inside) unfold(inside.id);
        if (node)
          announce(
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

  // 普通文件夹后面接这一层的智能文件夹；智能文件夹下面只有智能文件夹。
  const mix = (nodes: FolderNode[]): MixedNode[] =>
    nodes.map((node) => ({ ...node, smart: false, children: [...mix(node.children), ...under(null, node.id)] }));

  return {
    /** 普通文件夹树接上智能文件夹，成为侧栏里的那一棵。 */
    forest: (folderTree: FolderNode[]): MixedNode[] => [...mix(folderTree), ...under(null, null)],
    libraryId,
    /** 这一页查询用的安全模式视角：悬停看条件时按它解析。 */
    safe: actions?.safe ?? true,
    has: (id: string) => byId.has(id),
    folder: (id: string) => byId.get(id),
    count: (id: string) => countOf.get(id),
    warnings: (id: string) =>
      [
        (byId.get(id)?.invalidReferences.length ?? 0) > 0 && t("smartFolders.broken"),
        incomplete.has(id) && t("eagleReport.incomplete"),
        deletedInEagle.has(id) && t("eagleReport.sourceDeletedRow"),
      ].filter((warning): warning is string => !!warning),
    /** 等着起名的新智能文件夹放在哪一行下面：智能文件夹或普通文件夹的 id，null 为顶层，undefined 为没有。 */
    draftAt: draft ? (draft.parent ?? draft.folderId) : undefined,
    newInput: (
      <SidebarNameInput
        smart
        label={t("smartFolders.newName")}
        initial=""
        onDone={(name) => actions?.finishDraft(name)}
      />
    ),
    reveal,
    revealed: () => actions?.revealed(),
    isEditing: (id: string) => actions?.editing?.libraryId === libraryId && actions.editing.id === id,
    open: (id: string) => actions?.open(libraryId, id),
    edit: (folder: SmartFolder) => actions?.edit(folder, libraryId),
    rename: (node: MixedNode, name: string | null) => {
      if (name && name !== node.name) void run(renameSmartFolder(libraryId, node.id, name));
    },
    remove,
    move,
    moveToTop: (id: string) => void run(moveSmartFolder(libraryId, id, null, LAST, null)),
    /** 删掉普通文件夹时里面的智能文件夹一起删了，撤销时一起放回：两次都重读。 */
    removedWith: (ids: string[]) => {
      if (!on) return;
      refresh();
      gone(ids);
    },
    restored: () => {
      if (on) refresh();
    },
    back,
  };
}

export type SmartTree = ReturnType<typeof useSmartFolderTree>;

/**
 * 树里智能文件夹那几行的挪动与“存后展开”：拖动的转接（拖动跨好几帧，调用时用最新的树）、Alt + 方向键，
 * 以及刚存好的那个——沿路折起的先展开，再滚到那一行、焦点放上去。
 */
/** 新行所在的分支（或收着的托盘）刚展开时高度从 0 长开，滚的那一下还够不到它：在这段时间里每长完一层再滚一次。 */
const GROWTH_MS = 1000;

function followGrowth(row: HTMLElement) {
  const stop = new AbortController();
  row.ownerDocument.addEventListener(
    "transitionend",
    (event) => {
      if (event.propertyName === "height" && event.target instanceof Element && event.target.contains(row))
        row.scrollIntoView({ block: "nearest" });
    },
    { signal: stop.signal },
  );
  setTimeout(() => stop.abort(), GROWTH_MS);
}

export function useSmartRows(
  tree: SmartTree,
  forest: MixedNode[],
  folded: ReadonlySet<string>,
  toggleFold: (id: string) => void,
) {
  const nav = useRef<HTMLElement>(null);
  const latest = useRef({ tree, forest });
  latest.current = { tree, forest };
  const host = useRef<FolderDragHost>({
    move: (id, to) => latest.current.tree.move(latest.current.forest, id, to),
  }).current;
  useEffect(() => {
    const id = tree.reveal;
    if (!id) return;
    const path = (nodes: MixedNode[]): string[] | null => {
      for (const node of nodes) {
        if (node.id === id) return [];
        const below = path(node.children);
        if (below) return [node.id, ...below];
      }
      return null;
    };
    const ancestors = path(forest);
    if (!ancestors) return;
    const closed = ancestors.filter((a) => folded.has(a));
    if (closed.length > 0) return closed.forEach(toggleFold);
    const row = [...(nav.current?.querySelectorAll<HTMLElement>("button[data-folder-id]") ?? [])].find(
      (button) => button.dataset.folderId === id,
    );
    if (!row) return;
    // 存好后焦点自己落过来，不是画师按键移过来的：这一下不画焦点环，按了键或离开后照常（SmartFolderRow）。
    row.dataset.quietFocus = "";
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    followGrowth(row);
    tree.revealed();
  });
  /** Alt + 方向键挪智能文件夹；是挪动的按键时返回 true。 */
  const moveKey = (node: MixedNode, e: KeyboardEvent<HTMLButtonElement>) => {
    if (!keymapRegistry.matches("sidebar.moveFolder", e.nativeEvent)) return false;
    e.preventDefault();
    const step = e.ctrlKey || e.shiftKey || e.metaKey ? null : smartKeyMove(forest, node.id, e.key);
    const at = e.currentTarget.closest("nav.sidebar");
    if (step && at) void moveAndSettle(at, node.id, () => tree.move(forest, node.id, step), placesNow(at));
    return true;
  };
  return { nav, host, moveKey };
}

/** 智能文件夹的一行：样子与文件夹行相同，图标是 FolderSearch，张数算好再填；不接收拖来的图片。名字上悬停列出它的条件。 */
export function SmartFolderRow({
  tree,
  node,
  index,
  depth,
  parentId,
  parent,
  fold,
  current,
  onFold,
  onRename,
  onPointerDown,
  onMoveKey,
}: {
  tree: SmartTree;
  node: MixedNode;
  index: number;
  depth: number;
  parentId: string | null;
  parent: boolean;
  fold: boolean;
  current: boolean;
  onFold: () => void;
  onRename: () => void;
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
  onMoveKey: (e: KeyboardEvent<HTMLButtonElement>) => boolean;
}) {
  const { t } = useTranslation("library");
  const folder = tree.folder(node.id) as SmartFolder;
  const count = tree.count(node.id);
  const warnings = tree.warnings(node.id);
  const icon = <FolderSearch size={15} trigger="parent" strokeWidth={1.75} />;
  return (
    <FluidRow index={index}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={
            <button
              type="button"
              data-folder-id={node.id}
              data-smart=""
              className="sidebar-item k-row smart-folder-row"
              data-depth={depth}
              data-parent-folder={parentId ?? undefined}
              data-editing={tree.isEditing(node.id) || undefined}
              aria-current={current ? "page" : undefined}
              aria-label={count === undefined ? node.name : t("folders.folderCount", { name: node.name, count })}
              aria-description={warnings.length > 0 ? warnings.join("\n") : undefined}
              onClick={() => tree.open(node.id)}
              onDoubleClick={onRename}
              onPointerDown={onPointerDown}
              // 图片放不进智能文件夹：不接住，指针显示放不了；这一行不高亮，只变淡，离开或松手后复原。
              onDragOver={(e) => {
                if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
                e.currentTarget.dataset.refuse = "";
              }}
              onDragLeave={(e) => delete e.currentTarget.dataset.refuse}
              onDrop={(e) => delete e.currentTarget.dataset.refuse}
              onBlur={(e) => delete e.currentTarget.dataset.quietFocus}
              onKeyDown={(e) => {
                delete e.currentTarget.dataset.quietFocus;
                if (onMoveKey(e)) return;
                if (parent && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                  if ((e.key === "ArrowLeft") !== fold) {
                    e.preventDefault();
                    onFold();
                  }
                } else if (e.key === "F2") {
                  e.preventDefault();
                  onRename();
                } else if (isMenuKey(e)) {
                  e.preventDefault();
                  openMenuAt(e.currentTarget);
                }
              }}
              data-kubai-trigger
            />
          }
        >
          {parent ? (
            <Tip label={fold ? t("folders.unfold") : t("folders.fold")} side="right" focus={false}>
              <span
                className="k-row-icon k-fold smart-folder-fold"
                aria-hidden="true"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  onFold();
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
              >
                {icon}
              </span>
            </Tip>
          ) : (
            <span className="k-row-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <Name
            className="sidebar-label k-label"
            side="right"
            more={<SmartFolderQuery query={folder.query} libraryId={tree.libraryId} safe={tree.safe} />}
          >
            {node.name}
          </Name>
          {warnings.length > 0 && (
            <Tip label={<span className="smart-folder-warnings">{warnings.join("\n")}</span>} side="right">
              <span className="lib-warn smart-folder-warn" aria-hidden="true">
                <WarnIcon />
              </span>
            </Tip>
          )}
          <span className="sidebar-count k-label">{count ?? ""}</span>
        </ContextMenu.Trigger>
        <MenuPopup label={t("folders.actions", { name: node.name })} width={200}>
          <MenuItem
            icon={<SearchCheck size={14} trigger="parent" strokeWidth={1.75} />}
            onClick={() => tree.edit(folder)}
          >
            {t("smartFolders.editQuery")}
          </MenuItem>
          <MenuItem icon={<Pencil size={14} trigger="parent" strokeWidth={1.75} />} kbd="F2" onClick={onRename}>
            {t("folders.rename")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<FolderUp size={14} trigger="parent" strokeWidth={1.75} />}
            disabled={depth === 0}
            onClick={() => tree.moveToTop(node.id)}
          >
            {t("folders.moveToTop")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<FolderX size={14} trigger="parent" strokeWidth={1.75} />}
            danger
            onClick={() => tree.remove(node)}
          >
            {t("smartFolders.delete")}
          </MenuItem>
        </MenuPopup>
      </ContextMenu.Root>
    </FluidRow>
  );
}

/** 当前范围是这个图库里的哪个智能文件夹（还没读到时为 undefined）。 */
export function useSmartFolderName(scope: WorkspaceScope): string | undefined {
  const libraryId = scope.kind === "smartFolder" ? scope.libraryId : "";
  const list = useBackendMirror(smartFoldersMirror, libraryId, SMART_FOLDERS_VISIBLE && libraryId !== "");
  return scope.kind === "smartFolder" ? list.value?.find((f) => f.id === scope.id)?.name : undefined;
}
