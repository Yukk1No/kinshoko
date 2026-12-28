import { isTrashScope } from "../library/trashScope";
import { createContext, useCallback, useMemo, useRef, useState, type SetStateAction } from "react";
import type { SearchInput } from "../bindings/SearchInput";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderEdit } from "../bindings/SmartFolderEdit";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { createSmartFolder, editSmartFolder, setSmartFolderScope } from "../ipc/smartFolders";
import { useBackendMirror } from "../ipc/useBackendMirror";
import type { SmartFolderLocation, SmartFolderRequest } from "../library/SmartFolderDialog";
import { reconvertEagleSmartFolders } from "../state/eagleSmartFolders";
import { refreshSmartFolders, SMART_FOLDERS_VISIBLE, smartFoldersMirror } from "../state/smartFolders";

/** 新建从哪里开始：右键的智能文件夹（建成它的下级）或普通文件夹（建在它里面）；都不给是图库顶层。 */
export type SmartFolderPlace = { parent?: string; folderId?: string };

/** 能存进的图库：存为智能文件夹时可选的去处。 */
export type SmartFolderTarget = { libraryId: string; name: string };

export type SmartFolderActions = {
  /** 这一页查询用的安全模式视角，侧栏的张数按它读。 */
  safe: boolean;
  /** “新建智能文件夹…”：打开对话框，位置先填右键的那一行。 */
  startNew: (libraryId: string, at?: SmartFolderPlace) => void;
  open: (libraryId: string, id: string) => void;
  /** 撤销删除后回到刚才看的那个：和 `open` 不同，查找框照旧（删掉前在它里面查的还在）。 */
  back: (libraryId: string, id: string) => void;
  /** 右键“编辑条件…”：打开同一个对话框。 */
  edit: (folder: SmartFolder, libraryId: string) => void;
  /** 刚建好的智能文件夹：侧栏展开到它、滚到它那一行，之后调 `revealed`。 */
  reveal: { libraryId: string; id: string } | null;
  revealed: () => void;
};

/** 顶栏用的两样：“存为智能文件夹”的去处，打开智能文件夹时查找框前的纸签。 */
export type SmartFolderTopbar = {
  /** 正在看的智能文件夹：纸签写它的名字、范围与条件；`widen` 把收图范围改成整个图库，名称、位置与条件不变。 */
  current: {
    folder: SmartFolder;
    libraryId: string;
    safe: boolean;
    edit: () => void;
    widen: () => void;
  } | null;
  save: { here: SmartFolderTarget | null; targets: SmartFolderTarget[]; saveAs: (libraryId: string) => void } | null;
};

/** 新建与编辑共用的对话框；`session` 每次打开加一，上一次填的东西不带进来。 */
type SmartFolderDialogState = { session: number; open: boolean; request: SmartFolderRequest };

export const SmartFolderContext = createContext<SmartFolderActions | null>(null);

/** 正在看的普通文件夹（连同子文件夹）；不在文件夹里为 null。 */
function folderOf(scope: WorkspaceScope): string | null {
  return scope.kind === "library" && (scope.scope.kind === "folder" || scope.scope.kind === "folderTree")
    ? scope.scope.id
    : null;
}

/**
 * 智能文件夹的新建与编辑（docs/design/smart-folders.md 第 5 节，Q113、Q114）：两件事共用一个对话框，确认前什么都不改，
 * 取消后墙、查找框和侧栏都是原样。打开智能文件夹时查找框空着，墙由浏览范围筛。
 */
export function useSmartFolders({
  safe,
  search,
  changeSearch,
  workspaceScope,
  enterScope,
  status,
  onOpenBrowse,
  onEdited,
  onError,
}: {
  safe: boolean;
  search: SearchInput;
  changeSearch: (next: SetStateAction<SearchInput>) => void;
  workspaceScope: WorkspaceScope;
  /** 与在侧栏点一行相同：放下跳转、换范围、收回浮起的侧栏。 */
  enterScope: (scope: WorkspaceScope) => void;
  status: WorkspaceStatus | null;
  onOpenBrowse: () => void;
  /** 条件或位置改好了：正在看它（或它的下级）时墙要重新查。 */
  onEdited: () => void;
  onError: (error: unknown) => void;
}) {
  const [dialog, setDialog] = useState<SmartFolderDialogState | null>(null);
  const [reveal, setReveal] = useState<SmartFolderActions["reveal"]>(null);
  // 正在看的智能文件夹（查找框前的纸签）；侧栏读的是同一份，不另报读取失败。
  const viewing = workspaceScope.kind === "smartFolder" ? workspaceScope : null;
  const viewedList = useBackendMirror(smartFoldersMirror, viewing?.libraryId ?? "", SMART_FOLDERS_VISIBLE && !!viewing);
  const viewed = viewing ? viewedList.value?.find((f) => f.id === viewing.id) : undefined;
  // 刚建好的那一行还没展开到时画师去了别处：不再为它展开、滚动。
  if (reveal && !(viewing?.id === reveal.id && viewing.libraryId === reveal.libraryId)) setReveal(null);

  const show = useCallback(
    (request: SmartFolderRequest) => setDialog((last) => ({ session: (last?.session ?? 0) + 1, open: true, request })),
    [],
  );
  const close = () => setDialog((last) => last && { ...last, open: false });

  // 侧栏只订阅导航与编辑动作。读到新一页或查找框变化时，沿用原来的上下文。
  const actions = useMemo<SmartFolderActions>(() => {
    const startNew = (libraryId: string, at: SmartFolderPlace = {}) => {
      const parent = at.parent ?? null;
      const location: SmartFolderLocation = { parent, folderId: parent ? null : (at.folderId ?? null) };
      show({
        libraryId,
        folder: null,
        scope: parent ? { kind: "smartFolder", id: parent } : { kind: "library" },
        location,
        query: { conditions: [], exact: false },
      });
    };
    const edit = (folder: SmartFolder, libraryId: string) =>
      show({
        libraryId,
        folder,
        location: { parent: folder.parentId, folderId: folder.parentId ? null : folder.folderId },
        scope: folder.scope,
        query: folder.query,
      });
    // 主动点一行、或刚建好时清空查找：智能文件夹的条件不放进查找框（Q114）。
    const open = (libraryId: string, id: string) => {
      changeSearch((prev) => (prev.conditions.length ? { conditions: [], exact: prev.exact } : prev));
      enterScope({ kind: "smartFolder", libraryId, id });
    };
    return {
      open,
      back: (libraryId, id) => enterScope({ kind: "smartFolder", libraryId, id }),
      safe,
      startNew,
      edit,
      reveal,
      revealed: () => setReveal(null),
    };
  }, [safe, reveal, changeSearch, enterScope, show]);

  const rescoping = useRef(false);
  const topbar = useMemo<SmartFolderTopbar>(() => {
    // 收图范围的文件夹删掉以后，一步改成整个图库。连点两下只写一次：第二次的凭据已经旧了。
    const widen = (folder: SmartFolder, libraryId: string) => {
      if (rescoping.current) return;
      rescoping.current = true;
      setSmartFolderScope(libraryId, folder.id, folder.editToken, { kind: "library" })
        .then(() => {
          refreshSmartFolders(libraryId);
          reconvertEagleSmartFolders(libraryId);
          onEdited();
        }, onError)
        .finally(() => {
          rescoping.current = false;
        });
    };
    const current =
      viewing && viewed
        ? {
            folder: viewed,
            libraryId: viewing.libraryId,
            safe,
            edit: () => actions.edit(viewed, viewing.libraryId),
            widen: () => widen(viewed, viewing.libraryId),
          }
        : null;
    // 回收站与未归类没有对应的条件，存下来会变成别的范围：这两处不能存。
    const unsaveable =
      isTrashScope(workspaceScope) || (workspaceScope.kind === "library" && workspaceScope.scope.kind === "unassigned");
    if (!search.conditions.length || unsaveable) return { current, save: null };
    /** 能存进的图库（已连接的），按登记顺序。 */
    const targets: SmartFolderTarget[] =
      status?.libraries.filter((r) => !r.unavailable).map((r) => ({ libraryId: r.library.id, name: r.library.name })) ??
      [];

    /**
     * 查找框的条件存进哪里：在图库里时就是这个图库，在普通文件夹里时放进这个文件夹，在智能文件夹里时建成它的下级；
     * 全部图片里要画师挑图库。
     */
    const here: SmartFolderTarget | null = !("libraryId" in workspaceScope)
      ? targets.length === 1
        ? targets[0]
        : null
      : (targets.find((t) => t.libraryId === workspaceScope.libraryId) ?? null);
    const saveAs = (libraryId: string) => {
      const inSameLibrary = "libraryId" in workspaceScope && workspaceScope.libraryId === libraryId;
      const parent = inSameLibrary && workspaceScope.kind === "smartFolder" ? workspaceScope.id : null;

      const folderId = inSameLibrary ? folderOf(workspaceScope) : null;
      show({
        libraryId,
        folder: null,
        scope: parent
          ? { kind: "smartFolder", id: parent }
          : folderId
            ? { kind: "folder", id: folderId }
            : { kind: "library" },
        location: { parent, folderId },
        query: search,
      });
    };
    return { current, save: { here, targets, saveAs } };
  }, [actions.edit, onEdited, onError, safe, search, show, status?.libraries, viewed, viewing, workspaceScope]);

  const submit = async ({ libraryId, folder }: SmartFolderRequest, next: SmartFolderEdit) => {
    if (folder) {
      await editSmartFolder(libraryId, folder.id, folder.editToken, next);
      refreshSmartFolders(libraryId);
      // 名称变了，Eagle 转换报告里写的名称也跟着变。
      reconvertEagleSmartFolders(libraryId);
      onEdited();
      return close();
    }
    const id = await createSmartFolder(libraryId, next);
    refreshSmartFolders(libraryId);
    close();
    // 打开新建的那个；侧栏收着或在别的面板时先打开，新的一行才看得见。
    onOpenBrowse();
    actions.open(libraryId, id);
    setReveal({ libraryId, id });
  };

  // 挡板关着时什么都不交出去：侧栏与顶栏和现在一样，顶栏的 memo 也不因每次新建的对象重画。
  if (!SMART_FOLDERS_VISIBLE) return { actions: null, topbar: undefined, dialog: null };
  return {
    actions,
    topbar,
    dialog: dialog && {
      ...dialog,
      onCancel: close,
      onSubmit: (next: SmartFolderEdit) => submit(dialog.request, next),
    },
  };
}
