import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import type { DockItem } from "../ui/Dock";
import { MenuPopup, MenuSeparator } from "../ui/Menu";
import { stagePointerHandlers } from "../viewer/stagePointer";
import { useViewerGeometry } from "../viewer/useViewerGeometry";
import {
  runViewerTool,
  useViewerBackground,
  viewerGroundItems,
  viewerViewItems,
  ViewerViewMenuItems,
} from "../viewer/ViewerParts";
import { ViewerShell } from "../viewer/ViewerShell";
import { WinCtrls } from "../ui/WinCtrls";
import { usePixivViewerActions } from "./pixivViewerActions";
import { PixivViewerImages, usePixivViewerSource } from "./pixivViewerSource";
import type { CollectOptions } from "./useCollect";
import type { WorkReceipt } from "./workState";

/** 舞台窄于这个宽度时（最小窗口开着详情面板、200% 界面缩放），Dock 只留订阅动作、在 pixiv 打开与详情。 */
export const COMPACT_DOCK_BELOW = 440;

/**
 * 订阅页的查看器（#735）：共用查看器外壳（`ViewerShell`）的 pixiv Adapter。顶栏、缩放、平移、双击适合 / 100%、翻转、
 * 背景、按键、右键菜单与 Esc / 返回同图片页的查看器；图像来源是经后端转发的 pixiv 图（`usePixivViewerSource`），
 * 不为了看大图先收进资料库。Dock 与右键菜单只有订阅动作（`usePixivViewerActions`），没有资料库参考图的动作。
 */
export function PixivViewer({
  work,
  page,
  position,
  onStep,
  onBack,
  collected,
  busy,
  onCollect,
  onArtist,
  inspectorOpen = false,
  onToggleInspector,
}: {
  work: PixivWork;
  /** 看的是第几页（从 0 起）。 */
  page: number;
  position?: { index: number; total: number };
  onStep?: (delta: -1 | 1) => void;
  onBack: () => void;
  /** 账本里的这件作品（收了哪几页、收进了哪些图库）。 */
  collected: WorkReceipt | undefined;
  busy: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onArtist?: (artist: Artist) => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
}) {
  const { t } = useTranslation(["viewer", "subscriptions"]);
  const stage = useRef<HTMLDivElement>(null);
  const source = usePixivViewerSource(work, page);
  const geometry = useViewerGeometry(stage, source.natural);
  const { viewport, offset, setOffset, flipped, setFlipped, toggleFlip, reset, stagePoint } = geometry;
  const [background, setBackground] = useViewerBackground();
  const drag = useRef<{ id: number; x: number; y: number; offset: typeof offset } | null>(null);
  const select = useRef<{ id: number; start: { x: number; y: number } } | null>(null);
  // 换了一页：回到适合窗口、不翻转，同图片页换图。
  // biome-ignore lint/correctness/useExhaustiveDependencies(work.id): 换了作品就重置
  // biome-ignore lint/correctness/useExhaustiveDependencies(page): 换了一页就重置
  // biome-ignore lint/correctness/useExhaustiveDependencies(reset): 每次渲染都是新函数
  useLayoutEffect(() => {
    setFlipped(false);
    reset("fit");
    drag.current = null;
  }, [work.id, page, setFlipped]);
  const actions = usePixivViewerActions({
    work,
    page,
    collected,
    busy,
    onCollect,
    onArtist,
    from: () => stage.current,
  });
  const compact = viewport.width > 0 && viewport.width < COMPACT_DOCK_BELOW;
  const ground = viewerGroundItems(background, inspectorOpen);
  const items: DockItem[] = compact
    ? [...actions.slots, actions.openItem, ground[1]]
    : [...viewerViewItems(flipped), "sep", ...actions.slots, "sep", actions.openItem, ...ground];
  const tool = (id: string, member?: string) => {
    if (runViewerTool(id, member, { reset, toggleFlip, setBackground, onToggleInspector })) return;
    actions.onDock(id);
  };
  const name =
    work.pageCount > 1
      ? t("subscriptions:browse.pageCard", { title: work.title, page: work.pages[page].sourcePage + 1 })
      : work.title;
  return (
    <ViewerShell
      stage={stage}
      geometry={geometry}
      className="pw-viewer"
      name={name}
      position={position}
      onBack={onBack}
      onStep={onStep}
      background={background}
      onToggleInspector={onToggleInspector}
      barEnd={!inspectorOpen ? <WinCtrls /> : undefined}
      dragRegion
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
        natural: source.natural,
        setCrop: () => {},
        offset,
        setOffset,
        onDoubleClick: geometry.toggleFitPixelsAt,
      })}
      dock={{
        label: t("tools.label"),
        items,
        value: geometry.mode === "zoom" ? null : geometry.mode,
        onSelect: tool,
      }}
      menu={
        <MenuPopup label={t("menu.label")} width={220}>
          {actions.menu}
          <MenuSeparator />
          <ViewerViewMenuItems
            reset={reset}
            flipped={flipped}
            onToggleFlip={toggleFlip}
            background={background}
            setBackground={setBackground}
            inspectorOpen={inspectorOpen}
            onToggleInspector={onToggleInspector}
          />
        </MenuPopup>
      }
    >
      <PixivViewerImages
        source={source}
        shown={viewport.width > 0}
        placed={geometry.placed}
        scale={geometry.scale}
        flipped={flipped}
      />
    </ViewerShell>
  );
}
