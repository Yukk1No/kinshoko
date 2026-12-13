import { use, useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import { FolderSearch, FolderUp, FolderX, Pencil, SearchCheck } from "kubai-icons-react/line";
import type { FolderNode } from "../bindings/FolderNode";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { deleteSmartFolder, moveSmartFolder, renameSmartFolder, restoreSmartFolder } from "../ipc/smartFolders";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { isLensChanged } from "../ipc";
import { keymapRegistry } from "../keymap/registry";
import { useSafeModeSetting } from "../shell/useShellSettings";
import { eagleSmartFolderReportsMirror, isIncomplete, reconvertEagleSmartFolders } from "../state/eagleSmartFolders";
import {
  refreshSmartFolders,
  smartFolderCountsKey,
  smartFolderCountsMirror,
  smartFoldersMirror,
  smartFolderTree,
  SMART_FOLDERS_VISIBLE,
} from "../state/smartFolders";
import { FluidList, FluidRow } from "../ui/FluidList";
import { MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { Name } from "../ui/Name";
import { NameInput } from "../ui/NameInput";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";
import { WarnIcon } from "../ui/WarnIcon";
import { SmartFolderContext } from "../workspace/useSmartFolders";
import { armFolderDrag, type FolderDragHost } from "./folderDrag";
import { moveAndSettle, placesNow } from "./folderDragMotion";
import { keyMove, LAST, placeAfter, type FolderMove } from "./folderMove";
import { useFolded } from "./useFolded";

type Props = {
  libraryId: string;
  libraryName: string;
  scope: WorkspaceScope;
  onScope: (scope: WorkspaceScope) => void;
  onError: (error: unknown) => void;
};

/** 智能文件夹和它所有下级的 id。 */
function subtree(node: FolderNode): string[] {
  return [node.id, ...node.children.flatMap(subtree)];
}

/**
 * 图库托盘里文件夹树下面的智能文件夹（docs/design/smart-folders.md 第 5 节）：行的样子与文件夹相同，张数算好再填。
 * 改名、挪动（拖动或 Alt + 方向键）、删除照文件夹；图片不能拖进来，所以这一组自己是一个 `nav.sidebar`，
 * 不挂放下图片的处理，文件夹的拖动也不会把智能文件夹当落点。右键“编辑条件”把条件放进查找框。
 */
export function SmartFolderGroup(props: Props) {
  // 挡板关着时什么都不读、不画（S7 前界面与现在一样）。
  if (!SMART_FOLDERS_VISIBLE) return null;
  return <SmartFolderRows {...props} />;
}

function SmartFolderRows({ libraryId, libraryName, scope, onScope, onError }: Props) {
  const { t, i18n } = useTranslation("library");
  const actions = use(SmartFolderContext);
  const toast = useToast();
  const safeMode = useSafeModeSetting().value;
  const safe = actions?.safe ?? true;
  const list = useBackendMirror(smartFoldersMirror, libraryId);
  const counts = useBackendMirror(
    smartFolderCountsMirror,
    smartFolderCountsKey(libraryId, safe, safeMode?.generation ?? 0, i18n.language),
    safeMode !== null,
  );
  // 从 Eagle 转换来、条件不全的智能文件夹（第 7 节）；读不出时主窗口的报告记日志，这里不另报。
  const eagle = useBackendMirror(eagleSmartFolderReportsMirror, libraryId);
  const incomplete = new Set(eagle.value?.filter(isIncomplete).map((report) => report.smartFolderId));
  const deletedInEagle = new Set(eagle.value?.filter((r) => r.sourceDeleted).map((r) => r.smartFolderId));
  useMirrorErrorReport(list.error, onError);
  useMirrorErrorReport(counts.error, onError, isLensChanged);
  const folders = list.value ?? [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const nodes = smartFolderTree(folders);
  const countOf = new Map(counts.value?.map((c) => [c.id, c.count]));
  // 与文件夹的折起分开记：两棵树的 id 不会相同，但各写各的，不会互相覆盖。
  const [folded, toggleFold, closing] = useFolded(`smart.${libraryId}`);
  const [renaming, setRenaming] = useState<string | null>(null);
  const draft = actions?.draft?.libraryId === libraryId ? actions.draft : null;
  const editing = actions?.editing?.libraryId === libraryId ? actions.editing.id : null;
  const current = (id: string) =>
    scope.kind === "smartFolder" && scope.libraryId === libraryId && scope.id === id ? ("page" as const) : undefined;

  // 改名、删除、挪动后 Eagle 转换报告也跟着重读（名称、还在不在）。
  const refresh = () => {
    refreshSmartFolders(libraryId);
    reconvertEagleSmartFolders(libraryId);
  };
  const run = (p: Promise<unknown>) =>
    p.then(
      () => refresh(),
      (e) => onError(e),
    );

  // 删除回来时按那时的范围判断（与移除图库相同）：删除途中画师可能已经点了别处。
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const remove = (node: FolderNode) => {
    const removed = subtree(node);
    deleteSmartFolder(libraryId, node.id).then(
      (deleted) => {
        refresh();
        actions?.forget(libraryId, removed);
        // 正在看的智能文件夹（或它的下级）没了：回到这个图库的全部。
        const now = latestScope.current;
        if (now.kind === "smartFolder" && now.libraryId === libraryId && removed.includes(now.id))
          onScope({ kind: "library", libraryId, scope: { kind: "all" } });
        toast.show({
          title: t("smartFolders.deleted"),
          description: node.name,
          tone: "success",
          action: {
            label: t("deleteFolder.undo"),
            onClick: () => void run(restoreSmartFolder(libraryId, deleted)),
          },
        });
      },
      (e) => onError(e),
    );
  };

  /** 挪完读给读屏用户听的一句。 */
  const [moved, setMoved] = useState("");
  const moveTo = (folderId: string, to: FolderMove) => {
    const node = byId.get(folderId);
    const inside = to.parent === null ? undefined : byId.get(to.parent);
    const place = placeAfter(nodes, folderId, to);
    return moveSmartFolder(libraryId, folderId, to.parent, to.position).then(
      () => {
        refresh();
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
  const latest = useRef(moveTo);
  latest.current = moveTo;
  const host = useRef<FolderDragHost>({ move: (id, to) => latest.current(id, to) }).current;
  const disarm = useRef<() => void>(() => {});
  useEffect(() => () => disarm.current(), []);

  const newInput = (
    <NameInput label={t("smartFolders.newName")} initial="" onDone={(name) => actions?.finishDraft(name)} />
  );
  const inTree = (list: FolderNode[], id: string): boolean =>
    list.some((node) => node.id === id || inTree(node.children, id));

  let row = 0;
  const tree = (list: FolderNode[], depth = 0, folding = false, parentId: string | null = null) => (
    <ul
      role="group"
      className="sidebar-tree"
      style={{ "--depth": depth } as CSSProperties}
      data-closing={folding || undefined}
      inert={folding}
    >
      {list.map((node, i) => {
        const folder = byId.get(node.id) as SmartFolder;
        const parent = node.children.length > 0;
        const fold = parent && folded.has(node.id) && !(draft?.parent && inTree([node], draft.parent));
        const count = countOf.get(node.id);
        const warnings = [
          folder.invalidReferences.length > 0 && t("smartFolders.broken"),
          incomplete.has(node.id) && t("eagleReport.incomplete"),
          deletedInEagle.has(node.id) && t("eagleReport.sourceDeletedRow"),
        ].filter((warning): warning is string => !!warning);
        return (
          <li
            key={node.id}
            role="treeitem"
            aria-label={node.name}
            style={{ "--i": Math.min(i, 14) } as CSSProperties}
            aria-expanded={parent ? !fold : undefined}
            data-parent={parent || undefined}
            data-folded={fold || undefined}
          >
            {renaming === node.id ? (
              <NameInput
                label={t("smartFolders.name")}
                initial={node.name}
                onDone={(name) => {
                  setRenaming(null);
                  if (name && name !== node.name) void run(renameSmartFolder(libraryId, node.id, name));
                }}
              />
            ) : (
              <FluidRow index={row++}>
                <ContextMenu.Root>
                  <ContextMenu.Trigger
                    render={
                      <button
                        type="button"
                        data-folder-id={node.id}
                        className="sidebar-item k-row smart-folder-row"
                        data-depth={depth}
                        data-parent-folder={parentId ?? undefined}
                        data-editing={editing === node.id || undefined}
                        aria-current={current(node.id)}
                        aria-label={
                          count === undefined ? node.name : t("folders.folderCount", { name: node.name, count })
                        }
                        aria-description={warnings.length > 0 ? warnings.join("\n") : undefined}
                        onClick={() => actions?.open(libraryId, node.id)}
                        onDoubleClick={() => setRenaming(node.id)}
                        onPointerDown={(e) => {
                          disarm.current();
                          disarm.current = armFolderDrag(e.currentTarget, e.nativeEvent, host);
                        }}
                        onKeyDown={(e) => {
                          if (keymapRegistry.matches("sidebar.moveFolder", e.nativeEvent)) {
                            e.preventDefault();
                            const step = e.ctrlKey || e.shiftKey || e.metaKey ? null : keyMove(nodes, node.id, e.key);
                            const nav = e.currentTarget.closest("nav.sidebar");
                            if (step && nav)
                              void moveAndSettle(nav, node.id, () => moveTo(node.id, step), placesNow(nav));
                          } else if (parent && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                            if ((e.key === "ArrowLeft") !== fold) {
                              e.preventDefault();
                              toggleFold(node.id);
                            }
                          } else if (e.key === "F2") {
                            e.preventDefault();
                            setRenaming(node.id);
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
                            toggleFold(node.id);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                          }}
                        >
                          <FolderSearch size={15} trigger="parent" strokeWidth={1.75} />
                        </span>
                      </Tip>
                    ) : (
                      <span className="k-row-icon" aria-hidden="true">
                        <FolderSearch size={15} trigger="parent" strokeWidth={1.75} />
                      </span>
                    )}
                    <Name className="sidebar-label k-label">{node.name}</Name>
                    {warnings.length > 0 && (
                      <Tip label={<span className="smart-folder-warnings">{warnings.join("\n")}</span>} side="right">
                        <span className="lib-warn smart-folder-warn" aria-hidden="true">
                          <WarnIcon />
                        </span>
                      </Tip>
                    )}
                    {/* 张数算好再填，之前空着。 */}
                    <span className="sidebar-count k-label">{count ?? ""}</span>
                  </ContextMenu.Trigger>
                  <MenuPopup label={t("folders.actions", { name: node.name })} width={200}>
                    <MenuItem
                      icon={<SearchCheck size={14} trigger="parent" strokeWidth={1.75} />}
                      onClick={() => actions?.edit(folder, libraryId)}
                    >
                      {t("smartFolders.editQuery")}
                    </MenuItem>
                    <MenuItem
                      icon={<Pencil size={14} trigger="parent" strokeWidth={1.75} />}
                      kbd="F2"
                      onClick={() => setRenaming(node.id)}
                    >
                      {t("folders.rename")}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      icon={<FolderUp size={14} trigger="parent" strokeWidth={1.75} />}
                      disabled={depth === 0}
                      onClick={() => void run(moveSmartFolder(libraryId, node.id, null, LAST))}
                    >
                      {t("folders.moveToTop")}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      icon={<FolderX size={14} trigger="parent" strokeWidth={1.75} />}
                      danger
                      onClick={() => remove(node)}
                    >
                      {t("smartFolders.delete")}
                    </MenuItem>
                  </MenuPopup>
                </ContextMenu.Root>
              </FluidRow>
            )}
            {(parent || draft?.parent === node.id) && (
              <>
                {parent && (!fold || closing.has(node.id)) && tree(node.children, depth + 1, fold, node.id)}
                {draft?.parent === node.id && newInput}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );

  if (nodes.length === 0 && !draft) return null;
  return (
    <nav className="sidebar smart-folders" aria-label={t("smartFolders.treeOf", { name: libraryName })}>
      <FluidList indented>
        <div role="tree" aria-label={t("smartFolders.tree")} className="sidebar-folders">
          {tree(nodes)}
          {draft && (draft.parent === null || !byId.has(draft.parent)) && newInput}
        </div>
      </FluidList>
      <div className="sr-only" role="status">
        {moved}
      </div>
    </nav>
  );
}

/** 当前范围是这个图库里的哪个智能文件夹（还没读到时为 undefined）。 */
export function useSmartFolderName(scope: WorkspaceScope): string | undefined {
  const libraryId = scope.kind === "smartFolder" ? scope.libraryId : "";
  const list = useBackendMirror(smartFoldersMirror, libraryId, SMART_FOLDERS_VISIBLE && libraryId !== "");
  return scope.kind === "smartFolder" ? list.value?.find((f) => f.id === scope.id)?.name : undefined;
}
