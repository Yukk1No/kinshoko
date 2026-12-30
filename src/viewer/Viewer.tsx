import { type KeyboardEvent, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ColorFindContext } from "../colors/colorFind";
import type { ImageCard } from "../bindings/ImageCard";
import type { Region } from "../bindings/Region";
import { copyReferenceImage, displayUrl, isUnknownImage, pinReference, revealReferenceImage } from "../ipc";
import { captureImage, useCaptureSources } from "../desktop/captureSources";
import { cropOnScreen, toScreenRect, type CssRect, type Point, visibleRegion } from "./crop";
import { useTranslation } from "react-i18next";
import { useToast } from "../ui/Toast";
import type { KeymapAction } from "../keymap/registry";
import { returnFocusToViewer, runViewerTool, viewerDockItems, ViewerImages, ViewerMenu } from "./ViewerParts";
import { EyedropperLayer } from "./EyedropperLayer";
import { useEyedropper } from "./useEyedropper";
import { CropDock } from "./CropDock";
import { useViewerStage } from "./useViewerStage";
import { useViewerSource } from "./useViewerSource";
import { ViewerShell } from "./ViewerShell";
import { errorText } from "../ipc/commandError";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { COPIED_FOR } from "../library/ImageLook";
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
  /** 取色后点“找同色”；不给出时没有取色。 */
  onFindColor?: (hex: string) => void;
};

/**
 * 图片页的查看器：共用查看器外壳（`ViewerShell`）的资料库 Adapter（#735）。它盖在图片墙所在的区域（#179），
 * 原位置与已加载的卡片保留；左侧栏与旁边的详情侧栏照常可用。图片的信息与标签都在详情侧栏里，查看器不另放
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
  onFindColor,
}: Props) {
  const { t } = useTranslation(["viewer", "common", "colors"]);
  const colorFind = use(ColorFindContext);
  const toast = useToast();
  /** 刚复制了哪个色号。取了别的颜色就不算。 */
  const [copiedColor, setCopiedColor] = useState<string | null>(null);
  useEffect(() => {
    if (!copiedColor) return;
    const timer = window.setTimeout(() => setCopiedColor(null), COPIED_FOR);
    return () => window.clearTimeout(timer);
  }, [copiedColor]);
  /** 框选局部：选区（原图像素）、是否在框选模式、拖动中的起点（舞台上的 CSS 像素）。 */
  const [crop, setCrop] = useState<Region | null>(null);
  const [pinStatus, setPinStatus] = useState<"pending" | "pinnedPart" | "pinnedWhole" | null>(null);
  const [selecting, setSelecting] = useState(false);
  const select = useRef<{ id: number; start: Point } | null>(null);
  /** 黑白预览：只改这次查看里位图的显示，不存设置；换一张图或关掉查看器就回到彩色。 */
  const [grayscale, setGrayscale] = useState(false);
  const toggleGrayscale = () => setGrayscale((on) => !on);
  const [dragging, setDragging] = useState(false);
  // 换图保留缩放（#323）：放大对比一组图时不用每张重新放大。
  const viewerStage = useViewerStage({
    natural: card,
    itemKey: `${libraryId}\n${card.id}`,
    crop: { selecting, select, setSelecting, setDragging, setCrop, holdsDoubleClick: selecting || crop !== null },
  });
  const { ref: stage, geometry, background, setBackground, hideImage } = viewerStage;
  const dropper = useEyedropper({
    url: displayUrl(libraryId, card.id),
    stage: viewerStage,
    onFailed: () => toast.error(t("colors:dropper.readFailed")),
  });
  const { viewport, dpr, mode, flipped, toggleFlip, physicalWidth } = geometry;
  const { left, top, width, height, scale, shown, placed, reset } = geometry;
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
    setDragging(false);
    setGrayscale(false);
    return () => {
      active.current = null;
    };
  }, [detailKey]);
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
    const pointer = select.current;
    if (pointer && stage.current?.hasPointerCapture(pointer.id)) stage.current.releasePointerCapture(pointer.id);
    setCrop(null);
    setSelecting(false);
    setDragging(false);
    select.current = null;
  };
  const toggleSelecting = () => {
    dropper.close();
    setSelecting((on) => !on);
  };
  // 取色和框选都要在画上点，同一时间只开一样。
  const canDrop = !!colorFind && !!onFindColor;
  const toggleDropper = () => {
    if (!canDrop) return;
    cancelCrop();
    dropper.toggle();
  };
  const dropped = dropper.spot?.held ? dropper.spot.hex : null;
  const copyColor = () => {
    if (!dropped) return;
    const code = dropped.toUpperCase();
    navigator.clipboard.writeText(code).then(
      () => setCopiedColor(code),
      (e) => toast.error(t("colors:dropper.copyFailed", { error: errorText(e) })),
    );
  };
  const findColor = () => {
    if (dropped) onFindColor?.(dropped);
  };
  /** 资料库参考图才有的按键：黑白预览、复制、框选、钉住、移到回收站。 */
  const libraryKey = (action: KeymapAction | undefined, e: KeyboardEvent<HTMLElement>) => {
    if (dropper.key(e, { copy: copyColor, find: findColor })) return true;
    if (action === "viewer.copy" && !window.getSelection()?.toString()) {
      e.preventDefault();
      copy();
      return true;
    }
    const own: Partial<Record<KeymapAction, () => void>> = {
      "viewer.grayscale": toggleGrayscale,
      "viewer.cropMode": toggleSelecting,
      "viewer.eyedropper": canDrop ? toggleDropper : undefined,
      "viewer.pin": () => pin(null),
      "viewer.trash": onTrash,
    };
    const run = action ? own[action] : undefined;
    if (run) {
      e.preventDefault();
      run();
      return true;
    }
    if (action === "viewer.pinCrop" && crop && !(e.target instanceof Element && e.target.closest("button, select"))) {
      e.preventDefault();
      pin(crop);
      return true;
    }
    return false;
  };
  /** 返回（Esc）先收起取色或取消框选，再回到图片墙。 */
  const backKey = () => {
    if (dropper.back()) {
      returnFocusToViewer(stage.current?.querySelector(".drops"));
      return true;
    }
    if (!crop && !selecting && !select.current) return false;
    returnFocusToViewer(stage.current?.querySelector(".viewer-crop-tools"));
    cancelCrop();
    return true;
  };
  const shownCropRect = cropRect && crop && !dragging ? cropRect : null;
  // 与截图来源同一边界。只钉原图上的区域，不把替身、翻转、黑白或手工框选解释成视野。
  const visible =
    source.exactShown && !hideImage && !flipped && !grayscale && !selecting && !dragging && !crop
      ? visibleRegion(viewport, shown, natural)
      : null;
  const viewerTools = (detailsVisible: boolean) =>
    viewerDockItems(background, detailsVisible, flipped, visible, grayscale, canDrop ? dropper.on : undefined);
  const tool = (id: string, member?: string) => {
    if (runViewerTool(id, member, { reset, toggleFlip, setBackground })) return;
    if (id === "grayscale") toggleGrayscale();
    else if (id === "crop") toggleSelecting();
    else if (id === "eyedropper") toggleDropper();
    else if (id === "pin") pin(null);
    else if (id === "pinVisible" && visible) pin(visible);
  };
  const cropTool = (id: string) => {
    returnFocusToViewer(stage.current?.querySelector(".viewer-crop-tools"));
    if (id === "pin" && crop) pin(crop);
    else if (id === "redo") {
      setCrop(null);
      setSelecting(true);
    } else if (id === "cancel") cancelCrop();
  };
  const toolValue = selecting ? "crop" : mode === "zoom" ? null : mode;
  return (
    <ViewerShell
      stage={dropper.stage}
      className={dropper.on ? "is-dropping" : undefined}
      cropping={selecting || dragging || !!crop}
      inspectorOpen={inspectorOpen}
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
      menu={(details) => (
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
          {...details}
          onTrash={onTrash}
        />
      )}
    >
      <span className="sr-only" role="status">
        {pinStatus && pinStatus !== "pending" && t(pinStatus)}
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
      {dropper.spot && colorFind && !hideImage && (
        <EyedropperLayer
          spot={dropper.spot}
          stage={viewport}
          flipped={flipped}
          colors={colorFind}
          copied={copiedColor !== null && copiedColor === dropped?.toUpperCase()}
          onCopy={copyColor}
          onFind={findColor}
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
