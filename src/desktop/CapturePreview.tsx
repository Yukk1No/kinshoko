import { createContext, useContext, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Copy, Pin, Scan, Trash } from "kubai-icons-react/line";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { captureUrl } from "../ipc";
import type { DockItem } from "../ui/Dock";
import { MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { stagePointerHandlers } from "../viewer/stagePointer";
import { useViewerGeometry } from "../viewer/useViewerGeometry";
import {
  OneToOne,
  runViewerTool,
  useViewerBackground,
  viewerGroundItems,
  viewerViewItems,
} from "../viewer/ViewerParts";
import { ViewerShell } from "../viewer/ViewerShell";
import { captureTime } from "./captureGallery";

/**
 * 截图大图盖在哪里：有图库时是图片墙所在的区域（与参考图的查看器同一处），没有图库时是主区那张纸。
 * 工作区把这块元素放进来；截图侧栏在别处（测试、没有主区）时为 null，不画大图。
 */
export const CapturePreviewHost = createContext<HTMLElement | null>(null);

/**
 * 截图的大图（#149）：共用查看器外壳（`ViewerShell`）的截图 Adapter。不必先钉到桌面就能看清细节；
 * 缩放、平移、翻转、背景与 Esc 同图片页。Space 再按一次也收起，焦点回到原来那张卡片（由面板负责）。
 */
export function CapturePreview({
  entry,
  onBack,
  onPin,
  onCopy,
  onDelete,
}: {
  entry: CaptureEntry;
  onBack: () => void;
  onPin: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const host = useContext(CapturePreviewHost);
  if (!host) return null;
  return createPortal(
    <CaptureViewer entry={entry} onBack={onBack} onPin={onPin} onCopy={onCopy} onDelete={onDelete} />,
    host,
  );
}

function CaptureViewer({
  entry,
  onBack,
  onPin,
  onCopy,
  onDelete,
}: {
  entry: CaptureEntry;
  onBack: () => void;
  onPin: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(["desktop", "viewer"]);
  const stage = useRef<HTMLDivElement>(null);
  const natural = { width: Math.max(1, entry.width), height: Math.max(1, entry.height) };
  const geometry = useViewerGeometry(stage, natural);
  const { viewport, offset, setOffset, flipped, toggleFlip, reset, stagePoint } = geometry;
  const [background, setBackground] = useViewerBackground();
  const drag = useRef<{ id: number; x: number; y: number; offset: typeof offset } | null>(null);
  const select = useRef<{ id: number; start: { x: number; y: number } } | null>(null);
  const actions: DockItem[] = [
    {
      id: "pin",
      label: entry.pinned ? t("desktop:history.bringToFront") : t("desktop:history.pin"),
      icon: <Pin size={19} strokeWidth={1.75} trigger="parent" />,
      shortcut: "Enter",
    },
    {
      id: "copy",
      label: t("desktop:history.copy"),
      icon: <Copy size={19} strokeWidth={1.75} trigger="parent" />,
      shortcut: "Ctrl+C",
    },
    {
      id: "delete",
      label: t("desktop:history.delete"),
      icon: <Trash size={19} strokeWidth={1.75} trigger="parent" />,
      tone: "danger",
      shortcut: "Delete",
    },
  ];
  const run = (id: string) => {
    if (id === "pin") onPin();
    else if (id === "copy") onCopy();
    else if (id === "delete") onDelete();
  };
  return (
    <ViewerShell
      stage={stage}
      geometry={geometry}
      className="capture-viewer"
      name={captureTime(entry.createdAt)}
      onBack={onBack}
      background={background}
      onKey={(action, e) => {
        // 查看器里的按键：Space 收起（与打开同一个键），Enter 钉住，Ctrl C 复制，Delete 删除。
        // 焦点在返回、Dock 等按钮上时，Enter 与 Space 留给按钮本身。
        const onControl = e.target instanceof Element && !!e.target.closest("button, a[href], input, [role='button']");
        if ((e.key === " " || e.key === "Enter") && onControl) return false;
        if (e.key === " " || e.key === "Enter" || e.key === "Delete") {
          e.preventDefault();
          if (e.key === " ") onBack();
          else run(e.key === "Enter" ? "pin" : "delete");
          return true;
        }
        if (action === "viewer.copy") {
          e.preventDefault();
          onCopy();
          return true;
        }
        return false;
      }}
      stageProps={stagePointerHandlers({
        drag,
        select,
        selecting: false,
        selectable: false,
        flipped,
        stagePoint,
        setDragging: () => {},
        setSelecting: () => {},
        shown: geometry.shown,
        natural,
        setCrop: () => {},
        offset,
        setOffset,
        onDoubleClick: geometry.toggleFitPixelsAt,
      })}
      dock={{
        label: t("viewer:tools.label"),
        // 背景放在最后；截图没有详情面板，不放详情开关。
        items: [...viewerViewItems(flipped), "sep", ...actions, "sep", viewerGroundItems(background, false)[0]],
        value: geometry.mode === "zoom" ? null : geometry.mode,
        onSelect: (id, member) => {
          if (!runViewerTool(id, member, { reset, toggleFlip, setBackground })) run(id);
        },
      }}
      menu={
        <MenuPopup label={t("desktop:history.menuLabel")} width={220}>
          <MenuItem icon={<Pin size={14} strokeWidth={1.75} trigger="parent" />} kbd="Enter" onClick={onPin}>
            {entry.pinned ? t("desktop:history.bringToFront") : t("desktop:history.pin")}
          </MenuItem>
          <MenuItem icon={<Copy size={14} strokeWidth={1.75} trigger="parent" />} kbd="Ctrl C" onClick={onCopy}>
            {t("desktop:history.copy")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Scan size={14} strokeWidth={1.75} trigger="parent" />} kbd="0" onClick={() => reset("fit")}>
            {t("viewer:tools.fit")}
          </MenuItem>
          <MenuItem icon={<OneToOne size={14} />} kbd="1" onClick={() => reset("pixels")}>
            {t("viewer:originalPixels")}
          </MenuItem>
          <MenuCheckboxItem checked={flipped} onCheckedChange={toggleFlip} kbd="H">
            {t("viewer:tools.flipHorizontal")}
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuItem
            icon={<Trash size={14} strokeWidth={1.75} trigger="parent" />}
            kbd="Delete"
            danger
            onClick={onDelete}
          >
            {t("desktop:history.delete")}
          </MenuItem>
        </MenuPopup>
      }
    >
      {viewport.width > 0 && (
        <img
          className="viewer-image"
          src={captureUrl(entry.id)}
          alt=""
          draggable={false}
          data-flipped={flipped || undefined}
          style={{ ...geometry.placed, imageRendering: geometry.scale > 2 ? "pixelated" : "auto" }}
        />
      )}
    </ViewerShell>
  );
}
