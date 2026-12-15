import { isTrashScope } from "../library/trashScope";
import { createContext, useRef, useState, type SetStateAction } from "react";
import type { SearchInput } from "../bindings/SearchInput";
import type { SmartFolder } from "../bindings/SmartFolder";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { createSmartFolder, updateSmartFolderQuery } from "../ipc/smartFolders";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { refreshSmartFolders, SMART_FOLDERS_VISIBLE, smartFoldersMirror } from "../state/smartFolders";

/**
 * 侧栏里等着输入名字的新智能文件夹：放在哪个图库、哪个智能文件夹下（parent）或哪个普通文件夹里（folderId），
 * 存什么条件。两个位置最多给一个，都空是图库顶层。
 */
export type SmartFolderDraft = {
  libraryId: string;
  parent: string | null;
  folderId: string | null;
  query: SearchInput;
  /** 从新建的草稿存下来的：名字框就在占位行的位置，侧栏的选中不回到墙上的范围。 */
  held?: boolean;
};

/**
 * 新建智能文件夹、条件还在查找框里写（Item #176）：侧栏在落点（`parent` 或 `folderId`，都空是图库顶层）先占住一行，
 * 墙看 `view`，也就是建好以后它查的那个范围。
 */
export type SmartFolderComposing = { libraryId: string; parent: string | null; folderId: string | null; view: string };

/** 新建从哪里开始：右键的智能文件夹（建成它的下级）或普通文件夹（建在它里面）；都不给是图库顶层。 */
export type SmartFolderPlace = { parent?: string; folderId?: string };

/** 正在查找框里改条件的智能文件夹；`view` 是改条件时墙上看的范围（它所在的那一层）。 */
export type SmartFolderEditing = { libraryId: string; id: string; name: string; view: string };

/** 能存进的图库：存为智能文件夹时可选的去处。 */
export type SmartFolderTarget = { libraryId: string; name: string };

export type SmartFolderActions = {
  /** 这一页查询用的安全模式视角，侧栏的张数按它读。 */
  safe: boolean;
  draft: SmartFolderDraft | null;
  /** 侧栏的名字框输完（null 为放弃）。 */
  finishDraft: (name: string | null) => void;
  /** “新建智能文件夹”：墙转到落点所在的范围，侧栏占住一行，光标放进查找框，查找框旁出现“取消”“保存”。 */
  startNew: (libraryId: string, at?: SmartFolderPlace) => void;
  composing: SmartFolderComposing | null;
  /** 侧栏把选中标在这一行上，而不是墙上看的范围：正在改条件的那个，或新建的占位行（`id` 为 null）。 */
  held: { libraryId: string; id: string | null } | null;
  open: (libraryId: string, id: string) => void;
  /** 撤销删除后回到刚才看的那个：和 `open` 不同，查找框照旧（删掉前在它里面查的还在）。 */
  back: (libraryId: string, id: string) => void;
  /** 右键“编辑条件”：条件放进查找框，墙上看它所在的那一层。 */
  edit: (folder: SmartFolder, libraryId: string) => void;
  /** 刚存好的智能文件夹：侧栏展开到它、滚到它那一行，之后调 `revealed`。 */
  reveal: { libraryId: string; id: string } | null;
  revealed: () => void;
  editing: SmartFolderEditing | null;
  /**
   * 画师在侧栏点了一个范围：改条件、新建都放下。点到别的范围时换范围也会放下；点的是墙上正看着的那一行
   * （改顶层智能文件夹时的图库标题、新建时的那个文件夹）范围不变，要靠这里。
   */
  leave: () => void;
  /** 侧栏删掉了这些智能文件夹：正在编辑（或正在保存）的是其中之一时，这次编辑放下。 */
  forget: (libraryId: string, ids: string[]) => void;
};

/** 顶栏用的三样：“存为智能文件夹”的去处，编辑条件时的“保存”“取消”，打开智能文件夹时查找框前的条件条。 */
export type SmartFolderTopbar = {
  /** 正在看的智能文件夹（没在改条件、没在新建时）：条件条读它的条件，点条件条开始编辑。 */
  current: { folder: SmartFolder; libraryId: string; safe: boolean; edit: () => void } | null;
  save: { here: SmartFolderTarget | null; targets: SmartFolderTarget[]; saveAs: (libraryId: string) => void } | null;
  /** 改条件或新建时查找框旁的那一组；`isNew` 时 `name` 空着，写“新的智能文件夹”。 */
  editing: { name: string; isNew: boolean; canSave: boolean; save: () => void; cancel: () => void } | null;
};

export const SmartFolderContext = createContext<SmartFolderActions | null>(null);

const empty = (search: SearchInput): SearchInput => ({ conditions: [], exact: search.exact });

/** 正在看的普通文件夹（连同子文件夹）；不在文件夹里为 null。 */
function folderOf(scope: WorkspaceScope): string | null {
  return scope.kind === "library" && (scope.scope.kind === "folder" || scope.scope.kind === "folderTree")
    ? scope.scope.id
    : null;
}

/**
 * 智能文件夹的新建与编辑（docs/design/smart-folders.md 第 5 节，Q113、Q114）：条件只在查找框里编。
 * 打开智能文件夹时查找框空着，墙由浏览范围筛；改条件时墙退到它的上级，查找框里的就是它的全部条件。
 */
export function useSmartFolders({
  safe,
  search,
  changeSearch,
  workspaceScope,
  enterScope,
  status,
  onOpenBrowse,
  onError,
  root,
}: {
  safe: boolean;
  search: SearchInput;
  changeSearch: (next: SetStateAction<SearchInput>, folderLibrary?: string) => void;
  workspaceScope: WorkspaceScope;
  /** 与在侧栏点一行相同：放下跳转、换范围、收回浮起的侧栏。 */
  enterScope: (scope: WorkspaceScope) => void;
  status: WorkspaceStatus | null;
  onOpenBrowse: () => void;
  onError: (error: unknown) => void;
  /** 这一页的外壳：在里面找顶栏的查找框。 */
  root: HTMLElement | null;
}) {
  const [draft, setDraft] = useState<SmartFolderDraft | null>(null);
  const [editing, setEditing] = useState<SmartFolderEditing | null>(null);
  const [composing, setComposing] = useState<SmartFolderComposing | null>(null);
  const [reveal, setReveal] = useState<SmartFolderActions["reveal"]>(null);
  // 正在看的智能文件夹的条件（查找框前的条件条）；侧栏读的是同一份，不另报读取失败。
  const viewing = workspaceScope.kind === "smartFolder" ? workspaceScope : null;
  const viewedList = useBackendMirror(smartFoldersMirror, viewing?.libraryId ?? "", SMART_FOLDERS_VISIBLE && !!viewing);
  const viewed = viewing ? viewedList.value?.find((f) => f.id === viewing.id) : undefined;
  const scopeKey = JSON.stringify(workspaceScope);
  /** 每次开始编辑条件加一：保存回来时据此知道画师有没有又开始编辑别的。 */
  const session = useRef(0);
  const viewNow = useRef(scopeKey);
  viewNow.current = scopeKey;
  /** 删除回来时看的是那时的编辑，不是点删除那一刻的。 */
  const editingNow = useRef(editing);
  editingNow.current = editing;
  /** 点了“保存”、还没回来的那次编辑。 */
  const saving = useRef<SmartFolderEditing | null>(null);
  // 改条件时画师在侧栏点了别处：这次编辑放下，不回到原来的智能文件夹。
  if (editing && editing.view !== scopeKey) setEditing(null);
  // 新建时也一样：去了别处，草稿放下。
  if (composing && composing.view !== scopeKey) setComposing(null);
  // 刚存好的那一行还没展开到时画师去了别处：不再为它展开、滚动。
  if (
    reveal &&
    !(
      workspaceScope.kind === "smartFolder" &&
      workspaceScope.id === reveal.id &&
      workspaceScope.libraryId === reveal.libraryId
    )
  )
    setReveal(null);

  const go = enterScope;
  const focusSearch = () =>
    requestAnimationFrame(() => {
      (root ?? document).querySelector<HTMLElement>(".topbar .search-field input")?.focus();
    });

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
  // 回收站与未归类没有对应的条件，存下来会变成别的范围：这两处不能存。
  const unsaveable =
    isTrashScope(workspaceScope) || (workspaceScope.kind === "library" && workspaceScope.scope.kind === "unassigned");
  const canSave = !editing && !composing && search.conditions.length > 0 && !unsaveable;

  const saveAs = (libraryId: string) => {
    if (!canSave) return;
    const inSameLibrary = "libraryId" in workspaceScope && workspaceScope.libraryId === libraryId;
    const parent = inSameLibrary && workspaceScope.kind === "smartFolder" ? workspaceScope.id : null;
    // 放进文件夹就只在这个文件夹（连同子文件夹）里找，和墙上看到的一样，条件里不用再写文件夹。
    const folderId = inSameLibrary ? folderOf(workspaceScope) : null;
    // 名字框在侧栏的托盘里：侧栏收着或在别的面板时先打开。
    onOpenBrowse();
    setDraft({ libraryId, parent, folderId, query: search });
  };

  const finishDraft = (name: string | null) => {
    const pending = draft;
    setDraft(null);
    if (!pending || !name) return;
    const mine = session.current;
    const from = viewNow.current;
    createSmartFolder(pending.libraryId, name, pending.parent, pending.query, pending.folderId).then(
      (id) => {
        refreshSmartFolders(pending.libraryId);
        // 建好还在路上时画师开始编辑条件或换了范围：它照样出现在侧栏，但不清那边的查找框、不拉过去。
        if (session.current !== mine || viewNow.current !== from) return;
        // 打开新建的智能文件夹；条件已经存进去了，查找框空出来（Q114）。
        changeSearch(empty);
        go({ kind: "smartFolder", libraryId: pending.libraryId, id });
        setReveal({ libraryId: pending.libraryId, id });
      },
      (e) => onError(e),
    );
  };

  const startNew = (libraryId: string, at: SmartFolderPlace = {}) => {
    session.current += 1;
    onOpenBrowse();
    setDraft(null);
    // 正在改别的智能文件夹的条件：那次编辑放下，查找框空出来给新的条件。
    if (editing) {
      setEditing(null);
      changeSearch(empty);
    }
    const parent = at.parent ?? null;
    const folderId = parent ? null : (at.folderId ?? null);
    // 墙看建好以后它查的范围：上级智能文件夹的结果、这个文件夹连同子文件夹，或整个图库。
    const view: WorkspaceScope = parent
      ? { kind: "smartFolder", libraryId, id: parent }
      : folderId
        ? { kind: "library", libraryId, scope: { kind: "folderTree", id: folderId } }
        : { kind: "library", libraryId, scope: { kind: "all" } };
    go(view);
    setComposing({ libraryId, parent, folderId, view: JSON.stringify(view) });
    focusSearch();
  };

  /** 新建的草稿点了“保存”：占位行原地换成名字框；“取消”时放下，查找框空出来，墙留在原处。 */
  const finishComposing = (save: boolean) => {
    const current = composing;
    if (!current) return;
    setComposing(null);
    if (!save) return changeSearch(empty);
    // 名字框在侧栏里：窄窗口里浮起的侧栏选范围时收起了，先打开（和“存为智能文件夹”一样）。
    onOpenBrowse();
    setDraft({
      libraryId: current.libraryId,
      parent: current.parent,
      folderId: current.folderId,
      query: search,
      held: true,
    });
  };

  const edit = (folder: SmartFolder, libraryId: string) => {
    session.current += 1;
    onOpenBrowse();
    setDraft(null);
    setComposing(null);
    // 墙退到它所在的那一层，预览和保存后一样：上级智能文件夹的结果、所在文件夹连同子文件夹，或整个图库。
    const view: WorkspaceScope = folder.parentId
      ? { kind: "smartFolder", libraryId, id: folder.parentId }
      : folder.folderId
        ? { kind: "library", libraryId, scope: { kind: "folderTree", id: folder.folderId } }
        : { kind: "library", libraryId, scope: { kind: "all" } };
    changeSearch(folder.query, libraryId);
    go(view);
    setEditing({ libraryId, id: folder.id, name: folder.name, view: JSON.stringify(view) });
    focusSearch();
  };

  const finishEdit = (save: boolean) => {
    const current = editing;
    if (!current) return;
    const mine = session.current;
    setEditing(null);
    const back = () => {
      changeSearch(empty);
      go({ kind: "smartFolder", libraryId: current.libraryId, id: current.id });
    };
    if (!save) return back();
    saving.current = current;
    const done = () => {
      if (saving.current === current) saving.current = null;
    };
    updateSmartFolderQuery(current.libraryId, current.id, search).then(
      () => {
        done();
        refreshSmartFolders(current.libraryId);
        // 保存还在路上时画师又开始改别的、或换了范围：不把那边的查找框清掉，也不拉回来。
        if (session.current === mine && viewNow.current === current.view) back();
      },
      (e) => {
        done();
        // 没存上：还在原处时留在编辑里，条件不丢。
        if (session.current === mine && viewNow.current === current.view) setEditing(current);
        onError(e);
      },
    );
  };

  const forget = (libraryId: string, ids: string[]) => {
    const gone = (e: SmartFolderEditing | null) => e?.libraryId === libraryId && ids.includes(e.id);
    // 保存还在路上：没存上时也不再回到编辑里。
    if (gone(saving.current)) {
      session.current += 1;
      saving.current = null;
    }
    // 编辑的那个没了：取消会去一个不存在的地方，保存也存不进去，所以放下，查找框空出来，墙留在原处。
    if (gone(editingNow.current)) {
      session.current += 1;
      setEditing(null);
      changeSearch(empty);
    }
  };

  // 挡板关着时什么都不交出去：侧栏与顶栏和现在一样，顶栏的 memo 也不因每次新建的对象重画。
  if (!SMART_FOLDERS_VISIBLE) return { actions: null, topbar: undefined };
  // 主动点一行时清空查找。编辑时内部转到上级走 go，保留要修改的条件。
  const open = (libraryId: string, id: string) => {
    session.current += 1;
    setEditing(null);
    setComposing(null);
    changeSearch(empty);
    go({ kind: "smartFolder", libraryId, id });
  };
  const actions: SmartFolderActions = {
    open,
    back: (libraryId, id) => {
      session.current += 1;
      go({ kind: "smartFolder", libraryId, id });
    },
    safe,
    draft,
    finishDraft,
    startNew,
    composing,
    held: editing
      ? { libraryId: editing.libraryId, id: editing.id }
      : composing
        ? { libraryId: composing.libraryId, id: null }
        : draft?.held
          ? { libraryId: draft.libraryId, id: null }
          : null,
    edit,
    editing,
    forget,
    leave: () => {
      if (!editing && !composing) return;
      session.current += 1;
      setEditing(null);
      setComposing(null);
    },
    reveal,
    revealed: () => setReveal(null),
  };
  const topbar: SmartFolderTopbar = {
    current:
      viewing && viewed && !editing && !composing
        ? { folder: viewed, libraryId: viewing.libraryId, safe, edit: () => edit(viewed, viewing.libraryId) }
        : null,
    /** 查找框有条件时“存为智能文件夹”去哪里；`here` 为空时要从 `targets` 里挑。 */
    save: canSave ? { here, targets, saveAs } : null,
    editing: editing
      ? {
          name: editing.name,
          isNew: false,
          canSave: search.conditions.length > 0,
          save: () => finishEdit(true),
          cancel: () => finishEdit(false),
        }
      : composing && {
          name: "",
          isNew: true,
          canSave: search.conditions.length > 0,
          save: () => finishComposing(true),
          cancel: () => finishComposing(false),
        },
  };
  return { actions, topbar };
}
