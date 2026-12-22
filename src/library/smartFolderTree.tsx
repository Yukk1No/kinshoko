// 侧栏里的智能文件夹（docs/design/smart-folders.md 第 5 节，#1184）：与普通文件夹同一棵树，每一层普通文件夹在前、智能文件夹在后。
// 这里读智能文件夹、张数与 Eagle 报告，画智能文件夹的一行，处理改名、挪动、删除；树怎么排、怎么拖在 SidebarPane 与 folderDrag。
import { use, useLayoutEffect, useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { FolderNode } from "../bindings/FolderNode";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import {
  setSmartFolderScope,
  deleteSmartFolder,
  moveSmartFolder,
  renameSmartFolder,
  restoreSmartFolder,
} from "../ipc/smartFolders";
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
import { useToast } from "../ui/Toast";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import { SmartFolderContext, type SmartFolderPlace } from "../workspace/useSmartFolders";
import { keymapRegistry } from "../keymap/registry";
import type { FolderDragHost } from "./folderDrag";
import { moveAndSettle, placesNow } from "./folderDragMotion";
import { suggestScope } from "./smartFolderMove";
import { LAST, locate, placeAfter, smartKeyMove, type FolderMove, type MixedNode } from "./folderMove";

type Entry = Pick<SmartFolder, "id" | "name" | "parentId" | "folderId" | "ord">;

export function mixFolders<T extends Entry>(ordinary: FolderNode[], folders: readonly T[]) {
  const containers = new Set<string>();
  const byId = new Map<string, T>();
  const buckets = new Map<string | null, T[]>();
  const parents = new Map<string, string | null>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
    const parent = folder.parentId ?? folder.folderId;
    const bucket = buckets.get(parent) ?? [];
    bucket.push(folder);
    buckets.set(parent, bucket);
  }
  for (const bucket of buckets.values()) bucket.sort((a, b) => a.ord - b.ord);
  const mix = (nodes: FolderNode[], parent: string | null): MixedNode[] => {
    const result: MixedNode[] = nodes.map((node) => {
      parents.set(node.id, parent);
      const children = mix(node.children, node.id);
      if (children.some((child) => child.smart || containers.has(child.id))) containers.add(node.id);
      return { ...node, smart: false, children };
    });
    for (const { id, name } of buckets.get(parent) ?? []) {
      parents.set(id, parent);
      result.push({ id, name, count: 0, smart: true, children: mix([], id) });
    }
    return result;
  };
  return { forest: mix(ordinary, null), parents, containers, byId };
}

// 侧栏和空墙共享同一份不可变目录快照的混合树。折叠后仍可按当前普通夹订阅。
const mixedTrees = new WeakMap<FolderNode[], WeakMap<SmartFolder[], ReturnType<typeof mixFolders<SmartFolder>>>>();
export function mixedTree(ordinary: FolderNode[], rows: SmartFolder[]) {
  let entries = mixedTrees.get(ordinary);
  if (!entries) {
    entries = new WeakMap();
    mixedTrees.set(ordinary, entries);
  }
  let tree = entries.get(rows);
  if (!tree) {
    tree = mixFolders(ordinary, rows);
    entries.set(rows, tree);
  }
  return tree;
}

export function ancestors(parents: ReadonlyMap<string, string | null>, id: string | null | undefined) {
  const result = new Set<string>();
  let parent = id == null ? null : parents.get(id);
  while (parent != null) {
    result.add(parent);
    parent = parents.get(parent);
  }
  return result;
}

/** 一支里所有的 id（含它自己）。 */
export const branchIds = (node: MixedNode): string[] => [node.id, ...node.children.flatMap(branchIds)];

/**
 * 一个图库的智能文件夹。挡板关着时什么都不读，`at` 总是空的，侧栏和以前一样。
 * `announce` 是挪完读给读屏用户的那一句；`unfold` 展开挪进去的那一行。
 */
export function useSmartFolderTree({
  ordinary,
  descendants,
  libraryId,
  current,
  onLeave,
  stillLeft,
  onError,
  announce,
  unfold,
}: {
  ordinary: FolderNode[];
  descendants?: Record<string, number | undefined>;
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
  const countsKey = smartFolderCountsKey(libraryId, actions?.safe ?? true, safeMode?.generation ?? 0, i18n.language);
  const counts = useBackendMirror(smartFolderCountsMirror, countsKey, on && safeMode !== null);

  // 从 Eagle 转换来、条件不全的智能文件夹（第 7 节）；读不出时主窗口的报告记日志，这里不另报。
  const eagle = useBackendMirror(eagleSmartFolderReportsMirror, libraryId, on);
  useMirrorErrorReport(list.error, onError);
  useMirrorErrorReport(counts.error, onError, isLensChanged);
  const { forest, parents, containers, byId } = useMemo(
    () => mixedTree(ordinary, on ? (list.value ?? []) : []),
    [ordinary, on, list.value],
  );
  const countOf = new Map(counts.value?.map((c) => [c.id, c.count]));
  const incomplete = new Set(eagle.value?.filter(isIncomplete).map((r) => r.smartFolderId));
  const deletedInEagle = new Set(eagle.value?.filter((r) => r.sourceDeleted).map((r) => r.smartFolderId));

  const reveal = actions?.reveal?.libraryId === libraryId ? actions.reveal.id : null;
  const latest = useRef(current);
  latest.current = current;

  // 改名、删除、挪动后 Eagle 转换报告也跟着重读（名称、还在不在）。
  const refresh = () => {
    refreshSmartFolders(libraryId);
    reconvertEagleSmartFolders(libraryId);
  };
  const run = (p: Promise<unknown>) => p.then(refresh, onError);
  /** 删掉了这些智能文件夹（自己删的，或随普通文件夹一起删的）：正在看的没了就回到图库的全部。 */
  const gone = (ids: string[]) => {
    if (latest.current !== null && ids.includes(latest.current)) onLeave();
  };

  /** 撤销删除后回到刚才看的那个：画师还停在删掉时回到的图库的全部才回，查找框照旧。 */
  const back = (id: string) => {
    if (stillLeft()) actions?.back(libraryId, id);
  };

  const remove = (node: MixedNode) => {
    cancelSuggestion();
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
        action: { kind: "undo", onClick: () => void undo() },
      });
    }, onError);
  };

  // 只保留最近一次直接移动的建议。收起图库、换安全代次和删除都会令在途回调失效。
  const turn = useRef(0);
  const notice = useRef<{ key: string; valid: () => boolean } | null>(null);
  const cancelSuggestion = useCallback(() => {
    turn.current++;
    if (notice.current) toast.close(notice.current.key);
    notice.current = null;
  }, [toast]);
  useLayoutEffect(() => {
    if (!countsKey) return;
    return cancelSuggestion;
  }, [countsKey, cancelSuggestion]);
  const currentTree = useRef({ forest, byId, descendants, error: list.error });
  currentTree.current = { forest, byId, descendants, error: list.error };
  useLayoutEffect(() => {
    if (notice.current && !notice.current.valid()) cancelSuggestion();
  });
  const nameOf = (id: string) => locate(currentTree.current.forest, id)?.siblings.find((n) => n.id === id)?.name;
  const relocate = async (id: string, to: FolderMove) => {
    cancelSuggestion();
    const mine = turn.current;
    const folder = byId.get(id);
    if (!folder) return;
    const intoSmart = to.parent !== null && byId.has(to.parent);
    const next = suggestScope(folder, to.parent, intoSmart, to.parent ? descendants?.[to.parent] : undefined);
    const target = next?.kind === "folder" ? next.id : folder.scope.kind === "library" ? null : folder.scope.id;
    const name = target && nameOf(target);
    let token: string;
    try {
      token = await moveSmartFolder(
        libraryId,
        id,
        folder.editToken,
        intoSmart ? to.parent : null,
        to.position,
        intoSmart ? null : to.parent,
      );
    } catch (error) {
      onError(error);
      throw error;
    }
    refresh();
    if (!next || !target || !name || !safeMode || list.error) return;
    const narrowing = next.kind === "folder";
    const originalMoveToken = token;
    let pending = false;
    let changed = false;
    const valid = () => {
      const row = currentTree.current.byId.get(id);
      return (
        mine === turn.current &&
        !currentTree.current.error &&
        row?.name === folder.name &&
        row.scopeBase.kind !== "unavailable" &&
        nameOf(target) === name &&
        (pending ||
          row.editToken === token ||
          row.editToken === originalMoveToken ||
          row.editToken === folder.editToken) &&
        (!narrowing || changed || (currentTree.current.descendants?.[target] ?? 0) > 0)
      );
    };
    if (!valid()) return;
    const fail = (error: unknown) => {
      if (mine === turn.current) cancelSuggestion();
      onError(error);
    };
    const undo = () => {
      if (pending || !valid()) return;
      pending = true;
      void setSmartFolderScope(libraryId, id, token, folder.scope).then(refresh, fail);
    };
    const apply = () => {
      if (pending || changed || !valid()) return;
      pending = true;
      void setSmartFolderScope(libraryId, id, token, next).then((updated) => {
        refresh();
        if (!valid()) return;
        token = updated;
        changed = true;
        pending = false;
        toast.update(key, {
          tone: "success",
          title: narrowing ? t("smartFolders.changedOnly", { name }) : t("smartFolders.changedAll"),
          action: { kind: "undo", onClick: undo },
        });
      }, fail);
    };
    const long = narrowing && Array.from(name).length > 6;
    const key = toast.show({
      title: narrowing ? t("smartFolders.stillAll", { name: folder.name }) : t("smartFolders.stillOnly", { name }),
      description: long ? name : undefined,
      action: {
        label: narrowing ? (long ? t("smartFolders.here") : t("smartFolders.only", { name })) : t("smartFolders.all"),
        keepOpen: true,
        onClick: apply,
      },
      onClose: () => {
        if (notice.current?.key === key) {
          notice.current = null;
          turn.current++;
        }
      },
    });
    notice.current = { key, valid };
  };

  /** 挪到 to：上级是智能文件夹就成为它的下级，是普通文件夹就放进这个文件夹，两样不同时给。 */
  const move = (forest: MixedNode[], id: string, to: FolderMove) => {
    const node = byId.get(id);
    const inside = to.parent === null ? undefined : locate(forest, to.parent)?.siblings.find((n) => n.id === to.parent);
    const place = placeAfter(forest, id, to, (n) => (n as MixedNode).smart);
    return relocate(id, to).then(() => {
      if (inside) unfold(inside.id);
      if (node)
        announce(
          inside
            ? t("folders.movedInto", { name: node.name, parent: inside.name, place })
            : t("folders.movedTop", { name: node.name, place }),
        );
    });
  };

  return {
    forest,
    parents,
    libraryId,
    /** 这一页查询用的安全模式视角：悬停看条件时按它解析。 */
    safe: actions?.safe ?? true,
    hideZero: (id: string) => !list.error && descendants?.[id] === 0 && containers.has(id),
    has: (id: string) => byId.has(id),
    folder: (id: string) => byId.get(id),
    count: (id: string) => countOf.get(id),
    warnings: (id: string) =>
      [
        byId.get(id)?.scopeBase.kind === "unavailable" && t("smartFolders.dialog.unavailable"),
        (byId.get(id)?.invalidReferences.length ?? 0) > 0 && t("smartFolders.broken"),
        incomplete.has(id) && t("eagleReport.incomplete"),
        deletedInEagle.has(id) && t("eagleReport.sourceDeletedRow"),
      ].filter((warning): warning is string => !!warning),
    /** 右键的“新建智能文件夹…”；挡板关着时没有。 */
    startNew: on ? (place: SmartFolderPlace) => actions?.startNew(libraryId, place) : undefined,
    reveal,
    revealed: () => actions?.revealed(),
    open: (id: string) => actions?.open(libraryId, id),
    edit: (folder: SmartFolder) => actions?.edit(folder, libraryId),
    rename: (node: MixedNode, name: string | null) => {
      if (name && name !== node.name) void run(renameSmartFolder(libraryId, node.id, name));
    },
    remove,
    move,
    moveToTop: (id: string) =>
      void relocate(id, { parent: null, position: LAST }).catch(
        // 忽略失败：relocate 已经报给画师，这里只是不让拒绝的 Promise 没人接。
        () => {},
      ),
    /** 删掉普通文件夹时里面的智能文件夹一起删了，撤销时一起放回：两次都重读。 */
    removedWith: (ids: string[]) => {
      if (!on) return;
      cancelSuggestion();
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
 * 以及刚建好的那个——沿路折起的先展开，再滚到那一行、焦点放上去。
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

/** 当前范围是这个图库里的哪个智能文件夹（还没读到时为 undefined）。 */
export function useSmartFolderName(scope: WorkspaceScope): string | undefined {
  const libraryId = scope.kind === "smartFolder" ? scope.libraryId : "";
  const list = useBackendMirror(smartFoldersMirror, libraryId, SMART_FOLDERS_VISIBLE && libraryId !== "");
  return scope.kind === "smartFolder" ? list.value?.find((f) => f.id === scope.id)?.name : undefined;
}
