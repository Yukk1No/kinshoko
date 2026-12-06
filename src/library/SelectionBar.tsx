import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { FolderInput, FolderMinus, RotateCcw, Trash2, X } from "lucide-react";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { Sidebar } from "../bindings/Sidebar";
import {
  editImages,
  isCursorExpired,
  isLensChanged,
  onWorkspaceChanged,
  workspaceImage,
  workspaceSidebar,
} from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { Dock, type DockItem } from "../ui/Dock";
import { arcSpring } from "../ui/motion";
import { MenuItem } from "../ui/Menu";
import { useReducedMotion } from "../ui/reducedMotion";
import { flattenFolders, PermanentDeleteConfirm } from "./SelectionPanel";
import { useToast } from "../ui/Toast";
import { useCanActOnSelection } from "../wall/SelectionActionGate";

/** 悬浮栏文件夹菜单的工作区目录镜像：同一资料库与视角共用读取、事件失效、过期重试与防乱序。 */
const workspaceSidebarMirror = createBackendMirror<string, Sidebar>({
  read: (key) => {
    const [libraryId, safeMode] = JSON.parse(key) as [string, boolean];
    return workspaceSidebar(libraryId, safeMode);
  },
  stale: (error) => isCursorExpired(error) || isLensChanged(error),
  listen: (invalidate) => onWorkspaceChanged(() => invalidate()),
});
const workspaceSidebarKey = (libraryId: string | null, safeMode: boolean) => JSON.stringify([libraryId, safeMode]);

/**
 * 多选的悬浮操作栏（#98，#180）：查看器同款 Dock，浮在图片墙底部。读数是“已选 N 张”，每项一格图标：
 * 移到文件夹 | 移出此文件夹（文件夹浏览范围） | 移到回收站（轻提示里可撤销）；回收站里只有 恢复 | 永久删除…；最后是取消选择。
 * 只在选了两张及以上时出现（单张的这些操作在右键菜单里）。left 是 selectionBarPlacement 算出的水平位置；
 * onWidth 报告自己的宽度。升起、离开与左右挪动都用 Dock 的形变弹簧，减少动画时直接到位。
 * 选择定不下一个图库时（跨图库，或含多份来源的图）libraryId 是 null，操作交给 acrossLibraries。
 */
export function SelectionBar({
  libraryId,
  acrossLibraries,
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
  compact = false,
}: {
  libraryId: string | null;
  /** 与右键菜单同一条写入：按卡片显示的那份来源、按图库分组。folderLibrary 是这些来源共同的图库，没有就不能放进文件夹。 */
  acrossLibraries?: { folderLibrary: string | null; edit: (edits: ImageEdit[], clear: boolean) => void };
  scope: BrowseScope;
  ids: string[];
  count?: number;
  frozenActions?: {
    folderLibrary: string | null;
    edit: (edits: ImageEdit[], clear: boolean) => void;
    purge: () => void;
  };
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
}) {
  if (Reflect.has(window, "measureFrozenSelection")) performance.mark("fs-bar-render");
  useLayoutEffect(() => {
    if (Reflect.has(window, "measureFrozenSelection")) performance.mark("fs-bar-layout");
  });
  const { t } = useTranslation("inspector");
  const reduced = useReducedMotion();
  const toast = useToast();
  const canActOnSelection = useCanActOnSelection();
  const [purge, setPurge] = useState<{ ids: string[]; isCurrent: () => boolean; clear: () => void } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const currentIds = useRef(ids);
  currentIds.current = ids;
  const stillSelected = (picked: string[]) => {
    if (selectionIsCurrent?.() === false) return false;
    const current = currentIds.current;
    return (
      picked === current || (picked.length === current.length && picked.every((id, index) => id === current[index]))
    );
  };
  // 换了选中的图片就收起永久删除的确认；在渲染中比较，换选择的这一帧就不显示旧的确认。
  const currentPurge = purge?.isCurrent() ? purge : null;
  if (purge && !currentPurge) setPurge(null);

  const folderLibrary = libraryId ?? frozenActions?.folderLibrary ?? acrossLibraries?.folderLibrary ?? null;
  const sidebarKey = workspaceSidebarKey(folderLibrary, safeMode);
  const sidebar = useBackendMirror(workspaceSidebarMirror, sidebarKey, folderLibrary !== null);
  const folders = sidebar.value ? flattenFolders(sidebar.value.folders) : null;
  const refreshed = useRef({ key: sidebarKey, reloadKey });
  useLayoutEffect(() => {
    const before = refreshed.current;
    refreshed.current = { key: sidebarKey, reloadKey };
    if (folderLibrary !== null && before.key === sidebarKey && before.reloadKey !== reloadKey) {
      workspaceSidebarMirror.invalidate(sidebarKey);
    }
  }, [folderLibrary, sidebarKey, reloadKey]);

  // 观察者只接一次，报告时读这次渲染的 onWidth 与 compact。
  const reportWidth = useEffectEvent((width: number) => onWidth(width, compact));
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => reportWidth(el.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    // 只在挂上时接上观察；宽度变化由观察者报告。
  }, []);

  const edit = (edits: ImageEdit[], clear: boolean, picked: string[] = ids) => {
    if (!canActOnSelection() || selectionIsCurrent?.() === false) return;
    if (frozenActions) {
      frozenActions.edit(edits, clear);
      return;
    }
    if (libraryId === null) {
      acrossLibraries?.edit(edits, clear);
      return;
    }
    void editImages(libraryId, picked, edits).then(
      () => {
        if (clear && stillSelected(ids)) onClear();
        // 移到回收站能撤销：不先确认，给一个带“撤销”的轻提示。
        if (edits.length === 1 && edits[0].kind === "delete")
          toast.show({
            title: t("selection.trashed"),
            description: t("selection.trashedCount", { count: picked.length }),
            tone: "success",
            action: {
              label: t("selection.undo"),
              onClick: () => void editImages(libraryId, picked, [{ kind: "restore" }]).catch((e) => onError(e)),
            },
          });
      },
      (e) => {
        if (stillSelected(ids)) onError(e);
      },
    );
  };

  const removeFromFolder = (folderId: string) => {
    if (frozenActions) {
      frozenActions.edit([{ kind: "removeFromFolder", folderId }], true);
      return;
    }
    if (libraryId === null) return;
    const remove = (members: string[]) => edit([{ kind: "removeFromFolder", folderId }], true, members);
    if (scope.kind === "folder") {
      remove(ids);
      return;
    }
    void Promise.all(ids.map((id) => workspaceImage(libraryId, id))).then(
      (details) => {
        if (!stillSelected(ids)) return;
        const members = ids.filter((_, i) => details[i].folders.some((folder) => folder.id === folderId));
        if (members.length > 0) remove(members);
        else toast.show({ title: t("selection.notDirectlyInFolder"), tone: "info" });
      },
      (e) => {
        if (stillSelected(ids)) onError(e);
      },
    );
  };

  const hasFolders = !!folders?.length;
  const trash = scope.kind === "trash";
  const items: DockItem[] = [
    ...(trash
      ? []
      : [
          {
            id: "put",
            label: t("selection.moveToFolder"),
            icon: <FolderInput size={18} strokeWidth={1.75} />,
            disabled: !hasFolders,
            note: folders && !hasFolders ? t("selection.noFolders") : undefined,
            menuWidth: 220,
            menu: (folders ?? []).map((f) => (
              <MenuItem key={f.id} onClick={() => edit([{ kind: "addToFolder", folderId: f.id }], false)}>
                {f.label}
              </MenuItem>
            )),
          },
          // 选文件夹总是连同子文件夹（#608）：范围是 folderTree 时只移出直接在这个文件夹里的图，和右键菜单同一条规则。
          ...((scope.kind === "folder" || scope.kind === "folderTree") && libraryId !== null
            ? [
                {
                  id: "remove",
                  label: t("selection.removeFromFolder"),
                  icon: <FolderMinus size={18} strokeWidth={1.75} />,
                },
              ]
            : []),
          "sep" as const,
        ]),
    ...(trash
      ? [
          { id: "restore", label: t("selection.restore"), icon: <RotateCcw size={18} strokeWidth={1.75} /> },
          {
            id: "purge",
            label: t("selection.purge"),
            tone: "danger" as const,
            icon: <Trash2 size={18} strokeWidth={1.75} />,
          },
        ]
      : [
          {
            id: "delete",
            label: t("selection.trash"),
            shortcut: "Del",
            tone: "danger" as const,
            icon: <Trash2 size={18} strokeWidth={1.75} />,
          },
        ]),
    { id: "clear", label: t("selection.clear"), icon: <X size={18} strokeWidth={1.75} /> },
  ];
  const run = (id: string) => {
    if (id !== "clear" && (!canActOnSelection() || selectionIsCurrent?.() === false)) return;
    if (id === "remove" && (scope.kind === "folder" || scope.kind === "folderTree")) removeFromFolder(scope.id);
    else if (id === "restore") edit([{ kind: "restore" }], true);
    else if (id === "delete") edit([{ kind: "delete" }], true);
    else if (id === "purge" && frozenActions) frozenActions.purge();
    else if (id === "purge") setPurge({ ids, isCurrent: () => stillSelected(ids), clear: onClear });
    else if (id === "clear") onClear();
  };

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
          compact ? (
            <b aria-label={t("selection.count", { count })}>{t("selection.countShort", { count })}</b>
          ) : (
            <b>{t("selection.count", { count })}</b>
          )
        }
      />
      {currentPurge && libraryId !== null && scope.kind === "trash" && (
        <PermanentDeleteConfirm
          libraryId={libraryId}
          ids={currentPurge.ids}
          safeMode={safeMode}
          selectionIsCurrent={currentPurge.isCurrent}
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
