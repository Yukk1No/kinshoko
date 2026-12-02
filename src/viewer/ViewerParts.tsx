import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import type { Region } from "../bindings/Region";
import { changeSetting, shellSettings } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { cachedViewerBackground, rememberViewerBackground } from "./background";
import {
  Copy,
  Crop as CropIcon,
  FlipHorizontal2,
  FolderSearch,
  PanelRight,
  Palette,
  Pin,
  Scan,
  Trash2,
} from "lucide-react";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../ui/Menu";
import type { DockItem } from "../ui/Dock";
import type { CSSProperties, Dispatch, SetStateAction } from "react";

export type Background = "dark" | "mid" | "light" | "checker";
export const grounds: Background[] = ["dark", "mid", "light", "checker"];
/** 查看器 dock 底部留给自己的高度，框选 dock 不压在它上面。 */
export const DOCK_RESERVE = 76;
export const swatch = (ground: Background) => (
  <span className="viewer-swatch" data-ground={ground} aria-hidden="true" />
);
export const OneToOne = ({ size = 19 }: { size?: number }) => (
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

const VIEWER_BACKGROUND_KEY = "viewer-background";

/** 查看器背景的本机设置镜像（#794）：读取共享；画师选背景时立即接受新值，写入失败也保留本机缓存语义。 */
const viewerBackgroundMirror = createBackendMirror<typeof VIEWER_BACKGROUND_KEY, Background>({
  read: () => shellSettings().then((view) => view.viewerBackground ?? "mid"),
});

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
export function viewerViewItems(flipped = false): DockItem[] {
  return [
    { id: "fit", label: i18n.t("viewer:tools.fit"), icon: <Scan size={19} strokeWidth={1.75} />, shortcut: "0" },
    { id: "pixels", label: i18n.t("viewer:originalPixels"), icon: <OneToOne />, shortcut: "1" },
    {
      id: "flip",
      label: i18n.t("viewer:tools.flipHorizontal"),
      icon: <FlipHorizontal2 size={19} strokeWidth={1.75} />,
      shortcut: "H",
      pressed: flipped,
    },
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
      icon: <PanelRight size={19} strokeWidth={1.75} />,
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

/** 图片页查看器 dock 的工具。 */
export function viewerDockItems(background: Background, inspectorOpen: boolean, flipped = false): DockItem[] {
  return [
    ...viewerViewItems(flipped),
    "sep",
    { id: "crop", label: i18n.t("viewer:tools.crop"), icon: <CropIcon size={19} strokeWidth={1.75} />, shortcut: "F1" },
    { id: "pin", label: i18n.t("common:image.pinWhole"), icon: <Pin size={19} strokeWidth={1.75} />, shortcut: "P" },
    "sep",
    ...viewerGroundItems(background, inspectorOpen),
  ];
}

/** 舞台上的位图：精确来源、替身与读取中 / 失败的说明（#128）。 */
export function ViewerImages({
  viewport,
  src,
  swapIn,
  setFailedSrc,
  placed,
  scale,
  ready,
  derived,
  setDerived,
  derivedMounted,
  derivedStandIn,
  lastStandIn,
  isOriginal,
  failed,
  setRetry,
  hidden = false,
  flipped = false,
}: {
  viewport: { width: number };
  src: string;
  swapIn: (image: HTMLImageElement, loaded: string) => void;
  setFailedSrc: (src: string) => void;
  placed: CSSProperties;
  scale: number;
  ready: boolean;
  derived: { src: string; loaded: boolean } | null;
  setDerived: Dispatch<SetStateAction<{ src: string; loaded: boolean } | null>>;
  derivedMounted: boolean;
  derivedStandIn: boolean;
  lastStandIn: string | null;
  isOriginal: (address: string) => boolean;
  failed: boolean;
  setRetry: Dispatch<SetStateAction<number>>;
  hidden?: boolean;
  flipped?: boolean;
}) {
  const { t } = useTranslation("viewer");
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
          onLoad={(e) => swapIn(e.currentTarget, src)}
          onError={() => setFailedSrc(src)}
          style={{
            ...placed,
            imageRendering: scale > 2 ? "pixelated" : "auto",
            visibility: ready && !derivedStandIn && !hidden ? "visible" : "hidden",
          }}
        />
      )}
      {viewport.width > 0 && derivedMounted && derived && (
        <img
          key={`derived:${derived.src}`}
          className="viewer-stand-in is-derived"
          src={derived.src}
          alt=""
          aria-hidden="true"
          draggable={false}
          onLoad={() => setDerived((d) => (d?.src === derived.src ? { ...d, loaded: true } : d))}
          style={{ ...placed, visibility: derivedStandIn && !hidden ? "visible" : "hidden" }}
        />
      )}
      {viewport.width > 0 && lastStandIn && !hidden && (
        <img
          key={`last:${lastStandIn}`}
          className="viewer-stand-in"
          src={lastStandIn}
          alt=""
          aria-hidden="true"
          draggable={false}
          style={{ ...placed, imageRendering: scale > 2 && isOriginal(lastStandIn) ? "pixelated" : "auto" }}
        />
      )}
      {failed ? (
        <div className="viewer-message" role="alert">
          <p>{t("loadFailed")}</p>
          <button type="button" className="k-btn is-sm" onClick={() => setRetry((r) => r + 1)}>
            <span className="k-label">{t("retry")}</span>
          </button>
        </div>
      ) : (
        !hidden &&
        !ready &&
        !derivedStandIn &&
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
  copy,
  reveal,
  reset,
  flipped = false,
  onToggleFlip,
  background,
  setBackground,
  inspectorOpen,
  onToggleInspector,
  onTrash,
}: {
  pin: (region: Region | null) => void;
  pinPart: () => void;
  copy: () => void;
  reveal: () => void;
  reset: (next: "fit" | "pixels") => void;
  flipped?: boolean;
  onToggleFlip?: () => void;
  background: Background;
  setBackground: (background: Background) => void;
  inspectorOpen: boolean;
  onToggleInspector?: () => void;
  onTrash?: () => void;
}) {
  const { t } = useTranslation(["viewer", "common"]);
  return (
    <MenuPopup label={t("menu.label")} width={220}>
      <MenuItem icon={<Pin size={14} />} kbd="P" onClick={() => pin(null)}>
        {t("common:image.pinWhole")}
      </MenuItem>
      <MenuItem icon={<CropIcon size={14} />} kbd="F1" onClick={pinPart}>
        {t("common:image.pinPart")}
      </MenuItem>
      <MenuItem icon={<Copy size={14} />} kbd="Ctrl C" onClick={copy}>
        {t("common:image.copy")}
      </MenuItem>
      <MenuSeparator />
      <ViewerViewMenuItems
        reset={reset}
        flipped={flipped}
        onToggleFlip={onToggleFlip}
        background={background}
        setBackground={setBackground}
        inspectorOpen={inspectorOpen}
        onToggleInspector={onToggleInspector}
      />
      <MenuSeparator />
      <MenuItem icon={<FolderSearch size={14} />} onClick={reveal}>
        {t("common:image.reveal")}
      </MenuItem>
      {onTrash && (
        <>
          <MenuSeparator />
          <MenuItem icon={<Trash2 size={14} />} danger onClick={onTrash}>
            {t("common:image.trash")}
          </MenuItem>
        </>
      )}
    </MenuPopup>
  );
}

/** 两种查看器右键菜单共用的一组：适合窗口、原始像素、水平翻转、背景与详情。 */
export function ViewerViewMenuItems({
  reset,
  flipped = false,
  onToggleFlip,
  background,
  setBackground,
  inspectorOpen,
  onToggleInspector,
}: {
  reset: (next: "fit" | "pixels") => void;
  flipped?: boolean;
  onToggleFlip?: () => void;
  background: Background;
  setBackground: (background: Background) => void;
  inspectorOpen: boolean;
  onToggleInspector?: () => void;
}) {
  const { t } = useTranslation("viewer");
  return (
    <>
      <MenuItem icon={<Scan size={14} />} kbd="0" onClick={() => reset("fit")}>
        {t("tools.fit")}
      </MenuItem>
      <MenuItem icon={<OneToOne size={14} />} kbd="1" onClick={() => reset("pixels")}>
        {t("originalPixels")}
      </MenuItem>
      <MenuCheckboxItem checked={flipped} onCheckedChange={() => onToggleFlip?.()} kbd="H">
        {t("tools.flipHorizontal")}
      </MenuCheckboxItem>
      <MenuSubmenu icon={<Palette size={14} />} label={t("tools.background")} popupLabel={t("tools.background")}>
        <Menu.RadioGroup value={background} onValueChange={(value) => setBackground(value as Background)}>
          {grounds.map((ground) => (
            <MenuRadioItem key={ground} value={ground}>
              {t(`ground.${ground}`)}
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuSubmenu>
      <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={() => onToggleInspector?.()} kbd="I">
        {t("menu.inspector")}
      </MenuCheckboxItem>
    </>
  );
}
