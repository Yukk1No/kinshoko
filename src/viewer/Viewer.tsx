import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ImageCard } from "../bindings/ImageCard";
import type { Region } from "../bindings/Region";
import { copyReferenceImage, isUnknownImage, pinReference, revealReferenceImage } from "../ipc";
import { captureImage, useCaptureSources } from "../desktop/captureSources";
import {
  cropOnScreen,
  defaultCropRegion,
  moveCropRegion,
  resizeCropRegion,
  toScreenRect,
  type CssRect,
  type Point,
  visibleRegion,
} from "./crop";
import { useTranslation } from "react-i18next";
import { useDebouncedStatus } from "../ui/useDebouncedStatus";
import { useToast } from "../ui/Toast";
import type { KeymapAction } from "../keymap/registry";
import { runViewerTool, viewerDockItems, ViewerImages, ViewerMenu } from "./ViewerParts";
import { CropDock } from "./CropDock";
import { useViewerStage } from "./useViewerStage";
import { useViewerSource } from "./useViewerSource";
import { ViewerShell } from "./ViewerShell";
import { errorText } from "../ipc/commandError";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { imageDetailKey, imageDetailMirror } from "../state/library";

type Props = {
  libraryId: string;
  card: Omit<ImageCard, "thumbnail"> & Partial<Pick<ImageCard, "thumbnail">>;
  onClose: () => void;
  /** 画师按返回或 Esc；不给出时同 onClose。onClose 还用于这张图已不在时关闭。 */
  onBack?: () => void;
  /** 资料库报告列表过期时递增：重新确认这张图还在（可能被删除或被安全模式封印）。 */
  reloadKey?: number;
  /** 这张图在当前浏览结果里的位置（从 0 起）；给出时标题行显示序号与上一张 / 下一张。 */
  position?: { index: number; total: number };
  /** 换到上一张（-1）或下一张（1）。 */
  onStep?: (delta: -1 | 1) => void;
  /** 打开时即进入框选（图片墙右键“框选局部钉住”或页内 F1）；换到别的图后不再自动框选。 */
  startCrop?: boolean;
  /** 右键菜单“移到回收站”（#114）；不给出时（例如正在看回收站里的图）菜单里没有这一项。 */
  onTrash?: () => void;
  /** 旁边的详情侧栏是否显示着（#179）：I 键、dock 的“详情”与右键菜单的“详情”切换它。 */
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
};

/**
 * 图片页的查看器：共用查看器外壳（`ViewerShell`）的资料库 Adapter（#735）。它盖在图片墙所在的区域（#179），
 * 原位置与已加载的卡片保留；左侧栏、顶栏与旁边的详情侧栏照常可用。图片的信息与标签都在详情侧栏里，查看器不另放
 * 信息浮层；缩放比例在工具栏上。图走 ADR-0005 的两条显示管线（`useViewerSource`）。
 *
 * 钉到桌面（#65）：“钉住整图”，或 Shift+拖动（或先按“框选局部”）框出一块，按 Enter 或“钉住局部”。
 * 选区按原图像素记，标出“宽 × 高 原始像素”，缩放平移时边界不变。
 */
export function Viewer({
  libraryId,
  card,
  onClose,
  onBack = onClose,
  reloadKey = 0,
  position,
  onStep,
  startCrop = false,
  onTrash,
  inspectorOpen = false,
  onToggleInspector,
}: Props) {
  const { t } = useTranslation(["viewer", "common"]);
  /** 框选局部：选区（原图像素）、是否在框选模式、拖动中的起点（舞台上的 CSS 像素）。 */
  const [crop, setCrop] = useState<Region | null>(null);
  const [pinStatus, setPinStatus] = useState<"pending" | "pinnedPart" | "pinnedWhole" | null>(null);
  const [selecting, setSelecting] = useState(false);
  /** 两点定角模式下已点下的第一个角（舞台 CSS 像素）；取消框选或换图时清零。 */
  const [pendingCorner, setPendingCorner] = useState<Point | null>(null);
  const { status: cropStatus, announce: announceCropStatus, clear: clearCropStatus } = useDebouncedStatus();
  const select = useRef<{ id: number; start: Point; moved?: boolean } | null>(null);
  /** 黑白预览：只改这次查看里位图的显示，不存设置；换一张图或关掉查看器就回到彩色。 */
  const [grayscale, setGrayscale] = useState(false);
  const toggleGrayscale = () => setGrayscale((on) => !on);
  const [dragging, setDragging] = useState(false);
  // 换图保留缩放（#323）：放大对比一组图时不用每张重新放大。
  const viewerStage = useViewerStage({
    natural: card,
    itemKey: `${libraryId}\n${card.id}`,
    crop: {
      selecting,
      select,
      setSelecting,
      setDragging,
      setCrop,
      pendingCorner,
      setPendingCorner,
      holdsDoubleClick: selecting || crop !== null,
    },
  });
  const { ref: stage, geometry, background, setBackground, hideImage } = viewerStage;
  const { viewport, dpr, mode, flipped, toggleFlip, physicalWidth } = geometry;
  const { left, top, width, height, scale, shown, placed, reset } = geometry;
  const toast = useToast();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const source = useViewerSource({ libraryId, card, mode, physicalWidth });
  const detailKey = imageDetailKey(libraryId, card.id);
  // 每次打开都是一次新的查看。A → B → A 后，第一次 A 的回报也已过期。
  const active = useRef<{ key: string } | null>(null);
  useLayoutEffect(() => {
    active.current = { key: detailKey };
    setPinStatus(null);
    setCrop(null);
    setSelecting(false);
    setPendingCorner(null);
    setDragging(false);
    setGrayscale(false);
    clearCropStatus();
    return () => {
      active.current = null;
    };
  }, [detailKey, clearCropStatus]);
  // 在上面的重置之后执行，只在打开时一次。
  // biome-ignore lint/correctness/useExhaustiveDependencies(startCrop): 只在打开时看一次
  useLayoutEffect(() => {
    if (startCrop) setSelecting(true);
  }, []);
  useCaptureSources(() => {
    const image = stage.current?.querySelector<HTMLImageElement>("img.viewer-image");
    // 翻转或黑白时屏幕上的不是原图那个样子：不上报来源，截图按屏幕像素走。
    if (!image || hideImage || flipped || grayscale || !source.exactShown) return [];
    const reference = captureImage(image, stage.current!, libraryId, card.id, card.width, card.height);
    return reference ? [reference] : [];
  }, 100);
  // 单图详情与详情侧栏共用同一份后端镜像（#794）：文件名直接读镜像；这张图已不在
  // （被删除，或安全模式下被封印，查询返回 UnknownImage）时回到图片墙。
  // reloadKey 前进时重读；图片读取失败（换了失败的地址）也可能是这张图已不在，同样重新确认一次。
  // 换图时 lastFailure 随图归零，键也换了，不算。
  const detail = useBackendMirror(imageDetailMirror, detailKey, true, [reloadKey, source.lastFailure]);
  const name = detail.value?.originalName ?? null;
  useEffect(() => {
    if (detail.error === null || !isUnknownImage(detail.error)) return;
    if (active.current?.key === detailKey) closeRef.current();
  }, [detail.error, detailKey]);
  const natural = { width: card.width, height: card.height };
  const cropRect = crop && cropOnScreen(crop, shown, natural, flipped);
  const report = (
    visit: typeof active.current,
    reason: "pinFailed" | "copyFailed" | "revealFailed",
    error: unknown,
  ) => {
    if (!isUnknownImage(error)) toast.error(t(`common:image.${reason}`, { error: errorText(error) }));
    else if (visit && active.current === visit) closeRef.current();
  };
  /** 钉到桌面：整图（crop 为 null）或选区；钉图以它此刻在查看器里的位置为中心出现。 */
  const pin = (region: Region | null) => {
    if (pinStatus === "pending") return;
    setPinStatus("pending");
    const visit = active.current;
    const rect: CssRect = region ? cropOnScreen(region, shown, natural, flipped) : { x: left, y: top, width, height };
    pinReference(libraryId, card.id, region, toScreenRect(rect, viewport, dpr)).then(
      () => {
        if (active.current !== visit) return;
        setPinStatus(region ? "pinnedPart" : "pinnedWhole");
        // 只收掉钉住的那个框，等待期间可能已经在框下一处。
        if (region) setCrop((current) => (current === region ? null : current));
      },
      (e) => {
        if (active.current === visit) setPinStatus(null);
        report(visit, "pinFailed", e);
      },
    );
  };
  const copy = () => {
    const visit = active.current;
    copyReferenceImage(libraryId, card.id).then(
      () => toast.show({ title: t("common:image.copied"), tone: "success" }),
      (e) => report(visit, "copyFailed", e),
    );
  };
  const reveal = () => {
    const visit = active.current;
    revealReferenceImage(libraryId, card.id).catch((e) => report(visit, "revealFailed", e));
  };
  /** 钉住局部：已有选区就钉住它，否则进入框选。 */
  const pinPart = () => {
    if (crop) pin(crop);
    else setSelecting(true);
  };
  const cancelCrop = () => {
    setCrop(null);
    setSelecting(false);
    setPendingCorner(null);
    setDragging(false);
    select.current = null;
    clearCropStatus();
  };
  const toggleSelecting = () => {
    setSelecting((on) => {
      if (on) setPendingCorner(null);
      return !on;
    });
  };
  const announceCrop = (next: Region, immediate = false) => {
    announceCropStatus(
      t("crop.regionStatus", { x: next.x, y: next.y, width: next.width, height: next.height }),
      immediate,
    );
  };
  const createDefaultCrop = () => {
    const next = defaultCropRegion(viewport, shown, natural, flipped);
    setPendingCorner(null);
    setSelecting(false);
    setCrop(next);
    announceCrop(next, true);
  };
  const adjustCrop = (member: string, immediate = false, fine = false) => {
    if (!crop) return;
    const step = fine ? 1 : Math.max(1, Math.round(16 / Math.max(scale, 0.05)));
    const hSign = flipped ? -1 : 1;
    let next = crop;
    switch (member) {
      case "moveLeft":
        next = moveCropRegion(crop, -step * hSign, 0, natural);
        break;
      case "moveRight":
        next = moveCropRegion(crop, step * hSign, 0, natural);
        break;
      case "moveUp":
        next = moveCropRegion(crop, 0, -step, natural);
        break;
      case "moveDown":
        next = moveCropRegion(crop, 0, step, natural);
        break;
      case "widen":
        next = resizeCropRegion(crop, step, 0, natural);
        break;
      case "narrow":
        next = resizeCropRegion(crop, -step, 0, natural);
        break;
      case "taller":
        next = resizeCropRegion(crop, 0, step, natural);
        break;
      case "shorter":
        next = resizeCropRegion(crop, 0, -step, natural);
        break;
      default:
        return;
    }
    if (next !== crop) {
      setCrop(next);
      announceCrop(next, immediate);
    }
  };
  /** 资料库参考图才有的按键：黑白预览、复制、框选、钉住、移到回收站。 */
  const libraryKey = (action: KeymapAction | undefined, e: KeyboardEvent<HTMLElement>) => {
    if (action === "viewer.copy" && !window.getSelection()?.toString()) {
      e.preventDefault();
      copy();
      return true;
    }
    const own: Partial<Record<KeymapAction, () => void>> = {
      "viewer.grayscale": toggleGrayscale,
      "viewer.cropMode": toggleSelecting,
      "viewer.pin": () => pin(null),
      "viewer.trash": onTrash,
    };
    const run = action ? own[action] : undefined;
    if (run) {
      e.preventDefault();
      run();
      return true;
    }
    const onControl = e.target instanceof Element && !!e.target.closest("button, select");
    const inDock = e.target instanceof Element && !!e.target.closest(".k-dock");
    if (action === "viewer.createCrop" && selecting && !crop && !onControl) {
      e.preventDefault();
      createDefaultCrop();
      return true;
    }
    if (action === "viewer.pinCrop" && !onControl) {
      if (crop) {
        e.preventDefault();
        pin(crop);
        return true;
      }
      if (selecting) {
        e.preventDefault();
        createDefaultCrop();
        return true;
      }
    }
    if (crop && !inDock && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (action === "viewer.cropResize") {
        const resizeMap: Record<string, string> = {
          ArrowLeft: "narrow",
          ArrowRight: "widen",
          ArrowUp: "shorter",
          ArrowDown: "taller",
        };
        const member = resizeMap[e.key];
        if (member) {
          e.preventDefault();
          adjustCrop(member, false);
          return true;
        }
      } else if (!e.shiftKey) {
        const moveMap: Record<string, string> = {
          ArrowLeft: "moveLeft",
          ArrowRight: "moveRight",
          ArrowUp: "moveUp",
          ArrowDown: "moveDown",
        };
        const member = moveMap[e.key];
        if (member) {
          e.preventDefault();
          adjustCrop(member, false);
          return true;
        }
      }
    }
    return false;
  };
  /** 返回（Esc）先取消待定起点，再取消框选，最后回到图片墙。 */
  const backKey = () => {
    if (pendingCorner) {
      setPendingCorner(null);
      return true;
    }
    if (!crop && !selecting) return false;
    cancelCrop();
    return true;
  };
  const shownCropRect = cropRect && crop && !dragging ? cropRect : null;
  // 与截图来源同一边界。只钉原图上的区域，不把替身、翻转、黑白或手工框选解释成视野。
  const visible =
    source.exactShown && !hideImage && !flipped && !grayscale && !selecting && !dragging && !crop
      ? visibleRegion(viewport, shown, natural)
      : null;
  const viewerTools = viewerDockItems(background, inspectorOpen, flipped, visible);
  const tool = (id: string, member?: string) => {
    if (runViewerTool(id, member, { reset, toggleFlip, setBackground, onToggleInspector })) return;
    if (id === "crop") toggleSelecting();
    else if (id === "pin") pin(null);
    else if (id === "pinVisible" && visible) pin(visible);
  };
  const cropTool = (id: string, member?: string) => {
    if (id === "adjust" && member) {
      adjustCrop(member, true);
      return;
    }
    stage.current?.closest<HTMLElement>(".viewer")?.focus({ preventScroll: true });
    if (id === "pin" && crop) pin(crop);
    else if (id === "redo") {
      setCrop(null);
      setPendingCorner(null);
      setSelecting(true);
    } else if (id === "cancel") cancelCrop();
  };
  const toolValue = selecting ? "crop" : mode === "zoom" ? null : mode;
  return (
    <ViewerShell
      stage={viewerStage}
      loaded={{ src: source.ready ? source.src : null, settled: source.ready || source.failed }}
      grayscale={grayscale}
      name={name}
      position={position}
      onBack={onBack}
      onStep={onStep}
      onToggleInspector={onToggleInspector}
      onKey={libraryKey}
      onBackKey={backKey}
      dock={{ label: t("tools.label"), items: viewerTools, value: toolValue, onSelect: tool }}
      menu={
        // 查看器右键菜单（#102 表“查看器”行，#114）：每项另有 dock 按钮或快捷键。
        <ViewerMenu
          pin={pin}
          pinPart={pinPart}
          visible={visible}
          copy={copy}
          reveal={reveal}
          reset={reset}
          flipped={flipped}
          onToggleFlip={toggleFlip}
          grayscale={grayscale}
          onToggleGrayscale={toggleGrayscale}
          background={background}
          setBackground={setBackground}
          inspectorOpen={inspectorOpen}
          onToggleInspector={onToggleInspector}
          onTrash={onTrash}
        />
      }
    >
      <span className="sr-only" role="status">
        {pinStatus && pinStatus !== "pending" ? t(pinStatus) : cropStatus}
      </span>
      <ViewerImages
        source={source}
        viewport={viewport}
        placed={placed}
        scale={scale}
        hidden={hideImage}
        flipped={flipped}
        grayscale={grayscale}
      />
      {selecting && !crop && (
        <div className="viewer-crop-tip">
          {pendingCorner ? (
            <span role="status">{t("crop.cornerTip")}</span>
          ) : (
            <button type="button" className="k-btn is-sm" onClick={createDefaultCrop}>
              <span className="k-label">{t("crop.createDefault")}</span>
            </button>
          )}
        </div>
      )}
      {selecting && !crop && pendingCorner && (
        <span
          className="viewer-crop-corner"
          aria-hidden="true"
          style={{ left: pendingCorner.x, top: pendingCorner.y }}
        />
      )}
      {cropRect && crop && (
        <div
          className="viewer-crop"
          aria-label={t("selection")}
          style={{ left: cropRect.x, top: cropRect.y, width: cropRect.width, height: cropRect.height }}
        />
      )}
      {shownCropRect && crop && (
        <CropDock
          shownCropRect={shownCropRect}
          crop={crop}
          viewport={viewport}
          cropTool={cropTool}
          pinning={pinStatus === "pending"}
        />
      )}
    </ViewerShell>
  );
}
