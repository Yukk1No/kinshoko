import { useLayoutEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import type { DockItem } from "../ui/Dock";
import { MenuPopup, MenuSeparator } from "../ui/Menu";
import { useViewerStage } from "../viewer/useViewerStage";
import { runViewerTool, viewerGroundItems, viewerViewItems, ViewerViewMenuItems } from "../viewer/ViewerParts";
import { ViewerShell } from "../viewer/ViewerShell";
import { WinCtrls } from "../ui/WinCtrls";
import { usePixivInspectorContext } from "./PixivInspector";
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
 *
 * 开合由外面的查看器层（`ViewerLayer`）负责。查看器挂着的整段时间（含飞回、淡出）都向订阅页报告自己开着：
 * 窗口按钮这时画在查看器的顶栏上，角岛让开，全窗口只有一套（#1107）。
 */
export function PixivViewer({
  work,
  page,
  position,
  onStep,
  onBack,
  collected,
  busy,
  collectDisabled = false,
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
  /** 单件与按页收图现在不能点（`useCollect`）。 */
  collectDisabled?: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onArtist?: (artist: Artist) => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
}) {
  const { t } = useTranslation(["viewer", "subscriptions"]);
  const reportViewer = usePixivInspectorContext()?.reportViewer;
  const owner = useMemo(() => ({}), []);
  useLayoutEffect(() => {
    reportViewer?.(owner, true);
    return () => reportViewer?.(owner, false);
  }, [reportViewer, owner]);
  const source = usePixivViewerSource(work, page);
  // 换了一页：回到适合窗口、不翻转。
  const viewerStage = useViewerStage({
    natural: source.natural,
    itemKey: `${work.id}:${page}`,
    resetZoomOnChange: true,
  });
  const { ref: stage, geometry, background, setBackground, hideImage } = viewerStage;
  const { viewport, flipped, toggleFlip, reset } = geometry;
  const actions = usePixivViewerActions({
    work,
    page,
    collected,
    busy,
    collectDisabled,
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
      stage={viewerStage}
      loaded={
        source.sized ? { src: source.ready ? source.original : null, settled: source.ready || source.failed } : null
      }
      className="pw-viewer"
      name={name}
      position={position}
      onBack={onBack}
      onStep={onStep}
      onToggleInspector={onToggleInspector}
      barEnd={!inspectorOpen ? <WinCtrls /> : undefined}
      dragRegion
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
        hidden={hideImage}
      />
    </ViewerShell>
  );
}
