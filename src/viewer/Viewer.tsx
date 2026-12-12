import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ImageCard } from "../bindings/ImageCard";
import type { Region } from "../bindings/Region";
import { copyReferenceImage, isUnknownImage, pinReference, revealReferenceImage } from "../ipc";
import { captureImage, useCaptureSources } from "../desktop/captureSources";
import { useInPageShortcut } from "../desktop/inPageShortcut";
import { cropOnScreen, toScreenRect, type CssRect, type Point } from "./crop";
import { useTranslation } from "react-i18next";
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
  /** 打开时即进入框选（图片墙右键“框选局部钉住”或 F1）；换到别的图后不再自动框选。 */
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
  const [selecting, setSelecting] = useState(false);
  const select = useRef<{ id: number; start: Point } | null>(null);
  const [dragging, setDragging] = useState(false);
  // 换图保留缩放（#323）：放大对比一组图时不用每张重新放大。
  const viewerStage = useViewerStage({
    natural: card,
    itemKey: `${libraryId}\n${card.id}`,
    crop: { selecting, select, setSelecting, setDragging, setCrop, holdsDoubleClick: selecting || crop !== null },
  });
  const { ref: stage, geometry, background, setBackground, hideImage } = viewerStage;
  const { viewport, dpr, mode, flipped, toggleFlip, physicalWidth } = geometry;
  const { left, top, width, height, scale, shown, placed, reset } = geometry;
  const toast = useToast();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const activeCardRef = useRef({ libraryId, id: card.id });
  activeCardRef.current = { libraryId, id: card.id };
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const source = useViewerSource({ libraryId, card, mode, physicalWidth });
  // A crop belongs to one exact source, including same-sized images（翻转与手势由舞台重置）。
  // biome-ignore lint/correctness/useExhaustiveDependencies(libraryId): 换了图就重置
  // biome-ignore lint/correctness/useExhaustiveDependencies(card.id): 换了图就重置
  useLayoutEffect(() => {
    setCrop(null);
    setSelecting(false);
    setDragging(false);
  }, [libraryId, card.id]);
  // 在上面的重置之后执行，只在打开时一次。
  // biome-ignore lint/correctness/useExhaustiveDependencies(startCrop): 只在打开时看一次
  useLayoutEffect(() => {
    if (startCrop) setSelecting(true);
  }, []);
  useCaptureSources(() => {
    const image = stage.current?.querySelector<HTMLImageElement>("img.viewer-image");
    if (!image || hideImage || flipped || !source.exactShown) return [];
    const reference = captureImage(image, stage.current!, libraryId, card.id, card.width, card.height);
    return reference ? [reference] : [];
  }, 100);
  // 单图详情与详情侧栏共用同一份后端镜像（#794）：文件名直接读镜像；这张图已不在
  // （被删除，或安全模式下被封印，查询返回 UnknownImage）时回到图片墙。
  const detailKey = imageDetailKey(libraryId, card.id);
  const detail = useBackendMirror(imageDetailMirror, detailKey);
  const name = detail.value?.originalName ?? null;
  // 读取失败（换了失败的地址）也可能是这张图已不在，重新确认一次；换图时 lastFailure 随图归零，不算。
  const lastFailure = source.lastFailure;
  const detailCheck = useRef({ key: detailKey, reloadKey, lastFailure });
  useLayoutEffect(() => {
    const before = detailCheck.current;
    detailCheck.current = { key: detailKey, reloadKey, lastFailure };
    if (before.key === detailKey && (before.reloadKey !== reloadKey || before.lastFailure !== lastFailure))
      imageDetailMirror.invalidate(detailKey);
  }, [detailKey, reloadKey, lastFailure]);
  useEffect(() => {
    if (detail.error === null || !isUnknownImage(detail.error)) return;
    if (activeCardRef.current.libraryId === libraryId && activeCardRef.current.id === card.id) closeRef.current();
  }, [detail.error, libraryId, card.id]);
  const natural = { width: card.width, height: card.height };
  const cropRect = crop && cropOnScreen(crop, shown, natural, flipped);
  const isCurrentCard = (target: { libraryId: string; id: string }) =>
    mountedRef.current &&
    activeCardRef.current.libraryId === target.libraryId &&
    activeCardRef.current.id === target.id;
  /** 钉到桌面：整图（crop 为 null）或选区；钉图以它此刻在查看器里的位置为中心出现。 */
  const pin = (region: Region | null) => {
    const target = { libraryId, id: card.id };
    const rect: CssRect = region ? cropOnScreen(region, shown, natural, flipped) : { x: left, y: top, width, height };
    pinReference(target.libraryId, target.id, region, toScreenRect(rect, viewport, dpr)).then(
      () => {
        toast.show({ title: region ? t("pinnedPart") : t("pinnedWhole"), tone: "success" });
      },
      (e) => {
        if (isUnknownImage(e)) {
          if (isCurrentCard(target)) closeRef.current();
        } else {
          toast.error(t("common:image.pinFailed", { error: errorText(e) }));
        }
      },
    );
  };
  /** 复制图片、在资源管理器中显示（#105 的命令，#114 的查看器菜单）。 */
  const copy = () => {
    const target = { libraryId, id: card.id };
    copyReferenceImage(target.libraryId, target.id).then(
      () => {
        toast.show({ title: t("common:image.copied"), tone: "success" });
      },
      (e) => {
        if (isUnknownImage(e)) {
          if (isCurrentCard(target)) closeRef.current();
        } else {
          toast.error(t("common:image.copyFailed", { error: errorText(e) }));
        }
      },
    );
  };
  const reveal = () => {
    const target = { libraryId, id: card.id };
    revealReferenceImage(target.libraryId, target.id).catch((e) => {
      if (isUnknownImage(e)) {
        if (isCurrentCard(target)) closeRef.current();
      } else {
        toast.error(t("common:image.revealFailed", { error: errorText(e) }));
      }
    });
  };
  /** 钉住局部：已有选区就钉住它，否则进入框选。 */
  const pinPart = () => {
    if (crop) pin(crop);
    else setSelecting(true);
  };
  const cancelCrop = () => {
    setCrop(null);
    setSelecting(false);
    setDragging(false);
    select.current = null;
  };
  const toggleSelecting = () => setSelecting((on) => !on);
  useInPageShortcut(
    "F1",
    () => {
      const root = stage.current?.closest("section");
      const active = document.activeElement;
      return !!root && active instanceof Element && root.contains(active) && !active.closest("[role='menu']");
    },
    toggleSelecting,
  );
  /** 资料库参考图才有的按键：复制、框选、钉住。 */
  const libraryKey = (action: KeymapAction | undefined, e: KeyboardEvent<HTMLElement>) => {
    if (action === "viewer.copy" && !window.getSelection()?.toString()) {
      e.preventDefault();
      copy();
      return true;
    }
    const run = action === "viewer.cropMode" ? toggleSelecting : action === "viewer.pin" ? () => pin(null) : null;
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
  /** 返回（Esc）先取消框选，再回到图片墙。 */
  const backKey = () => {
    if (!crop && !selecting) return false;
    cancelCrop();
    return true;
  };
  const shownCropRect = cropRect && crop && !dragging ? cropRect : null;
  const viewerTools = viewerDockItems(background, inspectorOpen, flipped);
  const tool = (id: string, member?: string) => {
    if (runViewerTool(id, member, { reset, toggleFlip, setBackground, onToggleInspector })) return;
    if (id === "crop") toggleSelecting();
    else if (id === "pin") pin(null);
  };
  const cropTool = (id: string) => {
    if (id === "pin" && crop) pin(crop);
    else if (id === "redo") {
      setCrop(null);
      setSelecting(true);
    } else if (id === "cancel") cancelCrop();
  };
  const toolValue = selecting ? "crop" : mode === "zoom" ? null : mode;
  return (
    <ViewerShell
      stage={viewerStage}
      loaded={{ src: source.ready ? source.src : null, settled: source.ready || source.failed }}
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
          copy={copy}
          reveal={reveal}
          reset={reset}
          flipped={flipped}
          onToggleFlip={toggleFlip}
          background={background}
          setBackground={setBackground}
          inspectorOpen={inspectorOpen}
          onToggleInspector={onToggleInspector}
          onTrash={onTrash}
        />
      }
    >
      <ViewerImages
        source={source}
        viewport={viewport}
        placed={placed}
        scale={scale}
        hidden={hideImage}
        flipped={flipped}
      />
      {cropRect && crop && (
        <div
          className="viewer-crop"
          aria-label={t("selection")}
          style={{ left: cropRect.x, top: cropRect.y, width: cropRect.width, height: cropRect.height }}
        />
      )}
      {shownCropRect && crop && (
        <CropDock shownCropRect={shownCropRect} crop={crop} viewport={viewport} cropTool={cropTool} />
      )}
    </ViewerShell>
  );
}
