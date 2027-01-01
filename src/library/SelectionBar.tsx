import { isTrashScope } from "../library/trashScope";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { FolderInput, FolderMinus, RotateCcw, Trash, XSmall } from "kubai-icons-react/line";
import { type SelectionPin, useSelectionPinItem } from "../wall/selectionPin";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { ImageEdit } from "../bindings/ImageEdit";
import { editImages, workspaceImage } from "../ipc";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { workspaceSidebarKey, workspaceSidebarMirror } from "../state/library";
import { Dock, type DockItem } from "../ui/Dock";
import { arcSpring } from "../ui/motion";
import { useWorkspaceDirectories } from "./workspaceDirectoriesMirror";
import { SelectionFolderPicker } from "./SelectionFolderPicker";
import { useReducedMotion } from "../ui/reducedMotion";
import { PermanentDeleteConfirm } from "./SelectionPanel";
import { useToast } from "../ui/Toast";
import { useCanActOnSelection } from "../wall/SelectionActionGate";
import { removalIntent, type RemoveFromWall } from "../wall/removal";
import type { FolderPut } from "../wall/putInFolder";
import type { RemovalIntent } from "../wall/wallShared";

type SelectionActions = {
  folderLibrary: string | null;
  edit: (edits: ImageEdit[], clear: boolean) => void;
  purge: () => void;
};

const icon = { size: 18, strokeWidth: 1.75, trigger: "parent" } as const;

/**
 * 多选的悬浮操作栏（#98，#180）：查看器同款 Dock，浮在图片墙底部。读数是“已选 N 张”，每项一格图标：
 * 移到文件夹（正看着文件夹时）或加入文件夹 | 移出此文件夹（文件夹浏览范围） | 移到回收站（轻提示里可撤销）；回收站里只有 恢复 | 永久删除…；最后是取消选择。
 * 只在选了两张及以上时出现（单张的这些操作在右键菜单里）。left 是悬浮栏中心到图片墙左侧的距离；
 * onWidth 报告自己的宽度。升起、离开与左右挪动都用 Dock 的形变弹簧，减少动画时直接到位。
 * 钉图交给图片墙，与 P 一样按画师看见的格子选图。
 * 选择定不下一个图库时（跨图库，或含多份来源的图）libraryId 是 null，操作交给 acrossLibraries。
 */
export function SelectionBar({
  libraryId,
  acrossLibraries,
  removeSelected,
  onUndo,
  putInFolder,
  scope,
  ids,
  count = ids.length,
  frozenActions,
  selectionIsCurrent,
  onClear,
  reloadKey,
  onError,
  safeMode = false,
  left,
  onWidth,
  pin,
  compact = false,
}: {
  libraryId: string | null;
  /** 与右键菜单同一条写入：按卡片显示的那份来源、按图库分组。folderLibrary 是这些来源共同的图库，没有就不能放进文件夹。 */
  acrossLibraries?: SelectionActions;
  /** 定得下一个图库时：移到回收站、恢复与彻底删除先把选中的卡片从墙上移走，没做成的放回（#290、#181）。 */
  removeSelected?: (intent: RemovalIntent) => RemoveFromWall;
  /** 画师点击轻提示里的“撤销”时立即中止正在播放的离场演出。 */
  onUndo?: () => void;
  /** 把选中的图放进文件夹，与右键菜单同一条写入。 */
  putInFolder: (put: FolderPut) => void;
  scope: BrowseScope;
  ids: string[];
  count?: number;
  frozenActions?: SelectionActions;
  selectionIsCurrent?: () => boolean;
  onClear: () => void;
  reloadKey: number;
  onError: (error: unknown) => void;
  safeMode?: boolean;
  left: number;
  /** 量到的宽度，以及量的是不是紧凑的悬浮栏。 */
  onWidth: (width: number, compact: boolean) => void;
  /** 图片墙很窄时（selectionBarCompact）：读数只写“N 张”。 */
  compact?: boolean;
  pin?: SelectionPin;
}) {
  const { t } = useTranslation("inspector");
  const reduced = useReducedMotion();
  const toast = useToast();
  const trash = isTrashScope(scope);
  const pinItem = useSelectionPinItem(trash ? undefined : pin, onError);
  const canActOnSelection = useCanActOnSelection();
  const [purge, setPurge] = useState<{ ids: string[]; isCurrent: () => boolean; clear: () => void } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const currentIds = useRef(ids);
  currentIds.current = ids;
  const stillSelected = () => {
    if (selectionIsCurrent?.() === false) return false;
    const current = currentIds.current;
    return ids === current || (ids.length === current.length && ids.every((id, index) => id === current[index]));
  };
  // 换了选中的图片就收起永久删除的确认；在渲染中比较，换选择的这一帧就不显示旧的确认。
  const currentPurge = purge?.isCurrent() ? purge : null;
  if (purge && !currentPurge) setPurge(null);

  const actions = frozenActions ?? acrossLibraries;
  const folderLibrary = libraryId ?? actions?.folderLibrary ?? null;
  const sidebarKey = workspaceSidebarKey(folderLibrary, safeMode);
  const sidebar = useBackendMirror(workspaceSidebarMirror, sidebarKey, !trash && folderLibrary !== null, [reloadKey]);
  const folders = sidebar.value?.folders;
  const [picker, setPicker] = useState<{
    key: string;
    anchor: HTMLButtonElement;
    isCurrent: () => boolean;
  } | null>(null);
  /** 正看着的文件夹：图移走时离开它。 */
  const viewed = scope.kind === "folder" || scope.kind === "folderTree" ? scope.id : null;
  const currentPicker = !trash && folders?.length && picker?.key === sidebarKey && picker.isCurrent() ? picker : null;
  if (picker && !currentPicker) setPicker(null);
  const directories = useWorkspaceDirectories(safeMode, currentPicker !== null).value;

  const closePicker = (restore: boolean) => {
    setPicker(null);
    if (restore) currentPicker?.anchor.focus({ preventScroll: true });
  };

  // 观察者只接一次，报告时读这次渲染的 onWidth 与 compact。
  const reportWidth = useEffectEvent((width: number) => onWidth(width, compact));
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // The unpadded float shrink-wraps the Dock. Let layout report its width after
    // the count and controls have committed, including on the initial mount.
    const observer = new ResizeObserver(([entry]) => reportWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
    // 只在挂上时接上观察；宽度变化由观察者报告。
  }, []);

  const edit = (change: ImageEdit, picked = ids) => {
    if (!canActOnSelection() || selectionIsCurrent?.() === false) return;
    const edits = [change];
    if (frozenActions || libraryId === null) return actions?.edit(edits, true);
    const intent = removalIntent(edits);
    const editing = new Set(picked);
    const settle = intent && removeSelected?.(intent)((s) => s.libraryId === libraryId && editing.has(s.imageId));
    void editImages(libraryId, picked, edits).then(
      () => {
        settle?.(() => false);
        if (stillSelected()) onClear();
        // 移到回收站能撤销：不先确认，给一个带“撤销”的轻提示。
        if (change.kind === "delete")
          toast.show({
            title: t("selection.trashed"),
            description: t("selection.trashedCount", { count: picked.length }),
            tone: "success",
            action: {
              kind: "undo",
              onClick: () => {
                onUndo?.();
                void editImages(libraryId, picked, [{ kind: "restore" }]).catch(onError);
              },
            },
          });
      },
      (e) => {
        settle?.(() => true);
        // 写入已经发出：换了选择也要报告失败，不然以为上一批已经整理好。
        onError(e);
      },
    );
  };

  const removeFromFolder = (folderId: string) => {
    const remove = (members: string[]) => edit({ kind: "removeFromFolder", folderId }, members);
    if (frozenActions || scope.kind === "folder") return remove(ids);
    if (libraryId === null) return;
    void Promise.all(ids.map((id) => workspaceImage(libraryId, id))).then(
      (details) => {
        if (!stillSelected()) return;
        const members = ids.filter((_, i) => details[i].folders.some((folder) => folder.id === folderId));
        if (members.length > 0) remove(members);
        else toast.show({ title: t("selection.notDirectlyInFolder"), tone: "info" });
      },
      (e) => {
        if (stillSelected()) onError(e);
      },
    );
  };

  const hasFolders = !!folders?.length;
  const items: DockItem[] = [];
  if (pinItem) items.push(pinItem);
  if (trash) {
    items.push(
      { id: "restore", label: t("selection.restore"), icon: <RotateCcw {...icon} /> },
      { id: "purge", label: t("selection.purge"), tone: "danger", icon: <Trash {...icon} /> },
    );
  } else {
    items.push({
      id: "put",
      label: t(viewed === null ? "selection.addToFolder" : "selection.moveToFolder"),
      icon: <FolderInput {...icon} />,
      disabled: !hasFolders,
      note:
        folderLibrary === null
          ? t("selection.mixedLibraries")
          : folders && !hasFolders
            ? t("selection.noFolders")
            : undefined,
      popup: "dialog",
      expanded: !!currentPicker,
    });
    // 选文件夹总是连同子文件夹（#608）：范围是 folderTree 时只移出直接在这个文件夹里的图，和右键菜单同一条规则。
    if (viewed !== null && libraryId !== null)
      items.push({ id: "remove", label: t("selection.removeFromFolder"), icon: <FolderMinus {...icon} /> });
    items.push("sep", {
      id: "delete",
      label: t("selection.trash"),
      shortcut: "Del",
      tone: "danger",
      icon: <Trash {...icon} />,
    });
  }
  items.push({ id: "clear", label: t("selection.clear"), icon: <XSmall {...icon} /> });
  const run = (id: string) => {
    if (id !== "clear" && (!canActOnSelection() || selectionIsCurrent?.() === false)) return;
    if (id === "put") {
      const anchor = root.current?.querySelector<HTMLButtonElement>('[data-dock-id="put"] > button');
      if (currentPicker) closePicker(true);
      else if (anchor && hasFolders) setPicker({ key: sidebarKey, anchor, isCurrent: stillSelected });
    } else if (id === "remove" && viewed !== null) removeFromFolder(viewed);
    else if (id === "restore") edit({ kind: "restore" });
    else if (id === "delete") edit({ kind: "delete" });
    else if (id === "purge" && actions) actions.purge();
    else if (id === "purge") setPurge({ ids, isCurrent: stillSelected, clear: onClear });
    else if (id === "clear") onClear();
    else if (id === "pin" && pinItem) pin?.run();
  };

  const countLabel = t("selection.count", { count });
  const instant = { duration: 0 };
  return (
    <motion.div
      ref={root}
      className="selbar-float"
      initial={{ opacity: 0, y: reduced ? 0 : 24, x: left }}
      animate={{ opacity: 1, y: 0, x: left }}
      exit={{ opacity: 0, y: reduced ? 0 : 24 }}
      transition={reduced ? instant : arcSpring.morph}
    >
      <Dock
        label={t("selection.actions")}
        items={items}
        onSelect={run}
        className={compact ? "is-compact" : ""}
        readout={
          <b aria-label={compact ? countLabel : undefined}>
            {compact ? t("selection.countShort", { count }) : countLabel}
          </b>
        }
      />
      {currentPicker && folders && folderLibrary !== null && (
        <SelectionFolderPicker
          aboveBar
          moving={viewed !== null}
          anchor={currentPicker.anchor}
          folders={folders}
          libraryId={folderLibrary}
          safe={safeMode}
          providers={directories?.providers}
          onClose={closePicker}
          onChoose={(folderId, name) => {
            closePicker(true);
            if (currentPicker.isCurrent() && canActOnSelection())
              putInFolder({ libraryId: folderLibrary, folderId, name, from: viewed });
          }}
        />
      )}
      {currentPurge && libraryId !== null && trash && (
        <PermanentDeleteConfirm
          libraryId={libraryId}
          ids={currentPurge.ids}
          safeMode={safeMode}
          selectionIsCurrent={currentPurge.isCurrent}
          removeFromWall={removeSelected?.("purge")}
          onDone={() => {
            if (!currentPurge.isCurrent()) return;
            setPurge(null);
            currentPurge.clear();
          }}
          onCancel={() => setPurge(null)}
          onError={toast.error}
        />
      )}
    </motion.div>
  );
}
