import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import type { Region } from "../bindings/Region";
import { changeSetting } from "../ipc";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { VIEWER_BACKGROUND_KEY, type ViewerBackground, viewerBackgroundMirror } from "../state/settings";
import { cachedViewerBackground, rememberViewerBackground } from "./background";
// lucide 1.x 的 FlipHorizontal2 指中线是横的，画的是上下翻转；这里按图形的名字取。
import { TrianglesCenterlineDashedVertical } from "lucide-react";
import {
  Contrast,
  Copy,
  Crop as CropIcon,
  FolderSearch,
  PanelRight,
  Palette,
  Pin,
  Pipette,
  Scan,
  Trash,
} from "kubai-icons-react/line";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../ui/Menu";
import type { DockItem } from "../ui/Dock";
import type { CSSProperties } from "react";
import type { ViewerSource } from "./useViewerSource";

/** 临时控件即将移除时，只接回它自己持有的焦点。 */
export function returnFocusToViewer(control: Element | null | undefined) {
  if (control?.contains(document.activeElement)) {
    control.closest<HTMLElement>(".viewer")?.focus({ preventScroll: true });
  }
}

export type Background = ViewerBackground;
export const grounds: Background[] = ["dark", "mid", "light", "checker"];
export const swatch = (ground: Background) => (
  <span className="viewer-swatch" data-ground={ground} aria-hidden="true" />
);
export const OneToOne = ({ size = 16 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M8.5 10v5M8 10.5l.5-.5M15.5 10v5M15 10.5l.5-.5" />
    <path d="M12 11.2v.1M12 14v.1" />
  </svg>
);
/** 菜单里“水平翻转”的图标；截图查看器的菜单也用这一个。 */
export const FlipIcon = () => <TrianglesCenterlineDashedVertical size={14} strokeWidth={1.75} aria-hidden="true" />;

/** 查看器的背景：本设备设置，读到之前沿用本机缓存。只在画师选背景时写核心设置。 */
export function useViewerBackground() {
  const mirror = useBackendMirror(viewerBackgroundMirror, VIEWER_BACKGROUND_KEY);
  useEffect(() => {
    if (mirror.value !== null) rememberViewerBackground(mirror.value);
  }, [mirror.value]);
  const choose = useCallback((next: Background) => {
    viewerBackgroundMirror.accept(VIEWER_BACKGROUND_KEY, next);
    rememberViewerBackground(next);
    // 忽略失败：本机缓存已记下；写不进核心设置时只是下次启动不记得背景。
    void changeSetting({ kind: "viewerBackground", background: next }).catch(() => {});
  }, []);
  return [mirror.value ?? cachedViewerBackground(), choose] as const;
}

/** 两种查看器共用的看图工具：适合窗口、原始像素、水平翻转。 */
export function viewerViewItems(flipped = false, grayscale?: boolean): DockItem[] {
  return [
    {
      id: "fit",
      label: i18n.t("viewer:tools.fit"),
      icon: <Scan size={16} strokeWidth={1.75} trigger="parent" />,
      shortcut: "0",
    },
    { id: "pixels", label: i18n.t("viewer:originalPixels"), icon: <OneToOne />, shortcut: "1" },
    {
      id: "flip",
      label: i18n.t("viewer:tools.flipHorizontal"),
      icon: <TrianglesCenterlineDashedVertical size={16} strokeWidth={1.75} />,
      shortcut: "H",
      pressed: flipped,
    },
    ...(grayscale === undefined
      ? []
      : [
          {
            id: "grayscale",
            label: i18n.t("viewer:tools.grayscale"),
            icon: <Contrast size={16} strokeWidth={1.75} trigger="parent" />,
            shortcut: "G",
            pressed: grayscale,
          },
        ]),
  ];
}

/** 两种查看器共用的背景与详情开关。 */
export function viewerGroundItems(background: Background, inspectorOpen: boolean): DockItem[] {
  return [
    {
      id: "ground",
      label: i18n.t("viewer:tools.background"),
      icon: swatch(background),
      trayValue: background,
      tray: grounds.map((ground) => ({ id: ground, label: i18n.t(`viewer:ground.${ground}`), icon: swatch(ground) })),
    },
    {
      id: "inspector",
      label: inspectorOpen ? i18n.t("viewer:tools.hideInspector") : i18n.t("viewer:tools.showInspector"),
      icon: <PanelRight size={16} strokeWidth={1.75} trigger="parent" />,
      shortcut: "I",
    },
  ];
}

/** 共用工具的点按：适合窗口、原始像素、翻转、背景与详情。不是共用工具时返回 false，交给各自的 Adapter。 */
export function runViewerTool(
  id: string,
  member: string | undefined,
  {
    reset,
    toggleFlip,
    setBackground,
    onToggleInspector,
  }: {
    reset: (next: "fit" | "pixels") => void;
    toggleFlip: () => void;
    setBackground: (background: Background) => void;
    onToggleInspector?: () => void;
  },
): boolean {
  if (id === "fit" || id === "pixels") reset(id);
  else if (id === "flip") toggleFlip();
  else if (id === "ground" && member) setBackground(member as Background);
  else if (id === "inspector") onToggleInspector?.();
  else return false;
  return true;
}

function VisiblePin({ size }: { size: number }) {
  return (
    <span className="viewer-visible-pin" aria-hidden="true">
      <Scan size={size} strokeWidth={1.75} trigger="none" />
      <Pin size={Math.round(size * 0.72)} strokeWidth={2} trigger="parent" />
    </span>
  );
}

/** 图片页查看器 dock 的工具。 */
export function viewerDockItems(
  background: Background,
  inspectorOpen: boolean,
  flipped = false,
  visible: Region | null = null,
  grayscale = false,
  /** 取色开着没有；不能按颜色找时不给，也就没有这一项。 */
  dropping?: boolean,
): DockItem[] {
  return [
    ...viewerViewItems(flipped, grayscale),
    "sep",
    ...(dropping === undefined
      ? []
      : [
          {
            id: "eyedropper",
            label: i18n.t("colors:dropper.title"),
            icon: <Pipette size={16} strokeWidth={1.75} trigger="parent" />,
            shortcut: "E",
            pressed: dropping,
          },
        ]),
    {
      id: "pin",
      label: i18n.t("common:image.pinWhole"),
      icon: <Pin size={16} strokeWidth={1.75} trigger="parent" />,
      shortcut: "P",
    },
    // 只在“更多”和右键菜单里（ViewerDock.tsx）。
    ...(visible
      ? [{ id: "pinVisible", label: i18n.t("viewer:tools.pinVisible"), icon: <VisiblePin size={18} /> }]
      : []),
    {
      id: "crop",
      label: i18n.t("viewer:tools.crop"),
      icon: <CropIcon size={16} strokeWidth={1.75} trigger="parent" />,
    },
    "sep",
    ...viewerGroundItems(background, inspectorOpen),
  ];
}

/** 舞台上的位图：精确来源、替身与读取中 / 失败的说明（#128）。显示什么全看 `source`，这里只把它画出来、把事件交回去。 */
export function ViewerImages({
  source,
  viewport,
  placed,
  scale,
  hidden = false,
  flipped = false,
  grayscale = false,
}: {
  source: ViewerSource;
  viewport: { width: number };
  placed: CSSProperties;
  scale: number;
  hidden?: boolean;
  flipped?: boolean;
  grayscale?: boolean;
}) {
  const { t } = useTranslation("viewer");
  // 黑白只加在三层位图上：背景、选框、工具条和文字不受影响；关着时没有属性，也就没有滤镜。
  const gray = grayscale || undefined;
  const { src, ready, failed, derived, lastStandIn } = source;
  const derivedShown = derived?.shown ?? false;
  return (
    <>
      {viewport.width > 0 && (
        <img
          key={src}
          className="viewer-image"
          src={src}
          alt={t("imageAlt")}
          draggable={false}
          data-flipped={flipped || undefined}
          data-grayscale={gray}
          onLoad={(e) => source.sourceLoaded(e.currentTarget, src)}
          onError={() => source.sourceFailed(src)}
          style={{
            ...placed,
            imageRendering: scale > 2 ? "pixelated" : "auto",
            visibility: ready && !derivedShown && !hidden ? "visible" : "hidden",
          }}
        />
      )}
      {viewport.width > 0 && derived && (
        <img
          key={`derived:${derived.src}`}
          className="viewer-stand-in is-derived"
          data-grayscale={gray}
          src={derived.src}
          alt=""
          aria-hidden="true"
          draggable={false}
          onLoad={() => source.standInLoaded(derived.src)}
          style={{ ...placed, visibility: derived.shown && !hidden ? "visible" : "hidden" }}
        />
      )}
      {viewport.width > 0 && lastStandIn && !hidden && (
        <img
          key={`last:${lastStandIn.src}`}
          className="viewer-stand-in"
          data-grayscale={gray}
          src={lastStandIn.src}
          alt=""
          aria-hidden="true"
          draggable={false}
          style={{ ...placed, imageRendering: scale > 2 && lastStandIn.original ? "pixelated" : "auto" }}
        />
      )}
      {failed ? (
        <div className="viewer-message" role="alert">
          <p>{t("loadFailed")}</p>
          <button
            type="button"
            className="k-btn is-sm"
            onClick={(event) => {
              returnFocusToViewer(event.currentTarget);
              source.retry();
            }}
          >
            <span className="k-label">{t("retry")}</span>
          </button>
        </div>
      ) : (
        !hidden &&
        !ready &&
        !derivedShown &&
        !lastStandIn && (
          <p className="viewer-message" role="status">
            {t("loading")}
          </p>
        )
      )}
    </>
  );
}

/** 查看器右键菜单（#102 表“查看器”行，#114）：每项另有 dock 按钮或快捷键。 */
export function ViewerMenu({
  pin,
  pinPart,
  visible,
  copy,
  reveal,
  reset,
  flipped = false,
  onToggleFlip,
  grayscale,
  onToggleGrayscale,
  background,
  setBackground,
  inspectorOpen,
  onToggleInspector,
  onTrash,
}: {
  pin: (region: Region | null) => void;
  pinPart: () => void;
  visible: Region | null;
  copy: () => void;
  reveal: () => void;
  reset: (next: "fit" | "pixels") => void;
  flipped?: boolean;
  onToggleFlip?: () => void;
  grayscale?: boolean;
  onToggleGrayscale?: () => void;
  background: Background;
  setBackground: (background: Background) => void;
  inspectorOpen: boolean;
  onToggleInspector?: () => void;
  onTrash?: () => void;
}) {
  const { t } = useTranslation(["viewer", "common"]);
  return (
    <MenuPopup label={t("menu.label")} width={220}>
      <MenuItem icon={<Pin size={14} strokeWidth={1.75} trigger="parent" />} kbd="P" onClick={() => pin(null)}>
        {t("common:image.pinWhole")}
      </MenuItem>
      {visible && (
        <MenuItem icon={<VisiblePin size={14} />} onClick={() => pin(visible)}>
          {t("tools.pinVisible")}
        </MenuItem>
      )}
      <MenuItem icon={<CropIcon size={14} strokeWidth={1.75} trigger="parent" />} onClick={pinPart}>
        {t("common:image.pinPart")}
      </MenuItem>
      <MenuItem icon={<Copy size={14} strokeWidth={1.75} trigger="parent" />} kbd="Ctrl C" onClick={copy}>
        {t("common:image.copy")}
      </MenuItem>
      <MenuSeparator />
      <ViewerViewMenuItems
        reset={reset}
        flipped={flipped}
        onToggleFlip={onToggleFlip}
        grayscale={grayscale}
        onToggleGrayscale={onToggleGrayscale}
        background={background}
        setBackground={setBackground}
        inspectorOpen={inspectorOpen}
        onToggleInspector={onToggleInspector}
      />
      <MenuItem icon={<FolderSearch size={14} strokeWidth={1.75} trigger="parent" />} onClick={reveal}>
        {t("common:image.reveal")}
      </MenuItem>
      {onTrash && (
        <>
          <MenuSeparator />
          <MenuItem icon={<Trash size={14} strokeWidth={1.75} trigger="parent" />} kbd="Del" danger onClick={onTrash}>
            {t("common:image.trash")}
          </MenuItem>
        </>
      )}
    </MenuPopup>
  );
}

/**
 * 两种查看器右键菜单共用的一组：适合窗口、原始像素、水平翻转、背景与详情。
 * 有黑白预览的入口传入 `onToggleGrayscale`。
 */
export function ViewerViewMenuItems({
  reset,
  flipped = false,
  onToggleFlip,
  grayscale = false,
  onToggleGrayscale,
  background,
  setBackground,
  inspectorOpen,
  onToggleInspector,
}: {
  reset: (next: "fit" | "pixels") => void;
  flipped?: boolean;
  onToggleFlip?: () => void;
  grayscale?: boolean;
  onToggleGrayscale?: () => void;
  background: Background;
  setBackground: (background: Background) => void;
  inspectorOpen: boolean;
  onToggleInspector?: () => void;
}) {
  const { t } = useTranslation("viewer");
  return (
    <>
      <MenuItem icon={<Scan size={14} strokeWidth={1.75} trigger="parent" />} kbd="0" onClick={() => reset("fit")}>
        {t("tools.fit")}
      </MenuItem>
      <MenuItem icon={<OneToOne size={14} />} kbd="1" onClick={() => reset("pixels")}>
        {t("originalPixels")}
      </MenuItem>
      <MenuCheckboxItem icon={<FlipIcon />} checked={flipped} onCheckedChange={() => onToggleFlip?.()} kbd="H">
        {t("tools.flipHorizontal")}
      </MenuCheckboxItem>
      {onToggleGrayscale && (
        <MenuCheckboxItem
          icon={<Contrast size={14} strokeWidth={1.75} trigger="parent" />}
          checked={grayscale}
          onCheckedChange={onToggleGrayscale}
          kbd="G"
        >
          {t("tools.grayscale")}
        </MenuCheckboxItem>
      )}
      <MenuSubmenu
        icon={<Palette size={14} strokeWidth={1.75} trigger="parent" />}
        label={t("tools.background")}
        popupLabel={t("tools.background")}
      >
        <Menu.RadioGroup value={background} onValueChange={(value) => setBackground(value as Background)}>
          {grounds.map((ground) => (
            <MenuRadioItem key={ground} value={ground}>
              {t(`ground.${ground}`)}
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuSubmenu>
      <MenuCheckboxItem
        icon={<PanelRight size={14} strokeWidth={1.75} trigger="parent" />}
        checked={inspectorOpen}
        onCheckedChange={() => onToggleInspector?.()}
        kbd="I"
      >
        {t("menu.inspector")}
      </MenuCheckboxItem>
    </>
  );
}
