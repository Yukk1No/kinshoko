import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../i18n/format";
import { commandErrorOf, errorText } from "../ipc/commandError";
import { useSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import type { ViewerBoundary } from "../viewer/ViewerBar";
import type { WallStatus } from "./WallView";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import type { DockItem } from "../ui/Dock";
import { MenuPopup, MenuSeparator } from "../ui/Menu";
import { useViewerStage } from "../viewer/useViewerStage";
import { runViewerTool, viewerGroundItems, viewerViewItems, ViewerViewMenuItems } from "../viewer/ViewerParts";
import { ViewerShell } from "../viewer/ViewerShell";

import { usePixivInspectorContext } from "./PixivInspector";
import { usePixivViewerActions } from "./pixivViewerActions";
import { PixivViewerImages, usePixivViewerSource } from "./pixivViewerSource";
import type { CollectOptions } from "./useCollect";
import type { WorkReceipt } from "./workState";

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
  status,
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
  status?: WallStatus;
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
  const boundary = useViewerBoundary(status);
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
  const [grayscale, setGrayscale] = useState(false);
  const toggleGrayscale = () => setGrayscale((on) => !on);
  // biome-ignore lint/correctness/useExhaustiveDependencies(work.id): 换作品时恢复彩色
  // biome-ignore lint/correctness/useExhaustiveDependencies(page): 换页时恢复彩色
  useLayoutEffect(() => setGrayscale(false), [work.id, page]);
  const items = (detailsVisible: boolean): DockItem[] => [
    ...viewerViewItems(flipped, grayscale),
    "sep",
    ...actions.slots,
    "sep",
    actions.openItem,
    ...viewerGroundItems(background, detailsVisible),
  ];
  const tool = (id: string, member?: string) => {
    if (runViewerTool(id, member, { reset, toggleFlip, setBackground })) return;
    if (id === "grayscale") toggleGrayscale();
    else actions.onDock(id);
  };
  const name =
    work.pageCount > 1
      ? pageName(
          work.title,
          t("subscriptions:browse.pageCard", { title: work.title, page: work.pages[page].sourcePage + 1 }),
        )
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
      boundary={boundary}
      onBack={onBack}
      onStep={onStep}
      onToggleInspector={onToggleInspector}
      inspectorOpen={inspectorOpen}
      grayscale={grayscale}
      onKey={(action, e) => {
        if (action !== "viewer.grayscale") return false;
        e.preventDefault();
        toggleGrayscale();
        return true;
      }}
      dock={{
        label: t("tools.label"),
        items,
        value: geometry.mode === "zoom" ? null : geometry.mode,
        onSelect: tool,
      }}
      menu={(details) => (
        <MenuPopup label={t("menu.label")} width={220}>
          {actions.menu}
          <MenuSeparator />
          <ViewerViewMenuItems
            grayscale={grayscale}
            onToggleGrayscale={toggleGrayscale}
            reset={reset}
            flipped={flipped}
            onToggleFlip={toggleFlip}
            background={background}
            setBackground={setBackground}
            {...details}
          />
        </MenuPopup>
      )}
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

/** 分隔标点随作品名一起省略，保留译文里的页码。若译文不以作品名开头，就显示原文。 */
function pageName(title: string, label: string) {
  if (!label.startsWith(title)) return label;
  const tail = label.slice(title.length).replace(/^\p{P}+/u, "");
  return { head: label.slice(0, label.length - tail.length), tail };
}

/** 只在最后一张使用墙的分页状态。限流与墙尾一样，时间到了只解锁，不自动重试。 */
function useViewerBoundary(status?: WallStatus): ViewerBoundary | undefined {
  const { t } = useTranslation("subscriptions");
  const [subscription] = useSubscriptionStatus();
  const limited = commandErrorOf(status?.failed, "subscriptionSource")?.reason.code === "rateLimited";
  const until = limited ? subscription?.backoffUntil : null;
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (until == null || until <= now) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [until, now]);

  if (!status) return;
  if (status.failed != null) {
    const reason = t("browse.failed", { error: errorText(status.failed) });
    const retryAt = until != null && until > Date.now() ? Math.ceil(until / 1000) * 1000 : null;
    const clock = { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" } as const;
    const time = retryAt && formatDateTime(retryAt, { month: "short", day: "numeric", ...clock });
    return {
      kind: "retry",
      label: retryAt
        ? t("browse.viewerRetryAt", { time: formatDateTime(retryAt, clock) })
        : t("browse.viewerNextFailed"),
      detail: time ? t("browse.retryAt", { reason, time }) : reason,
      action: t("browse.viewerRetry"),
      run: retryAt ? undefined : status.retry,
    };
  }
  if (status.resume) return { kind: "more", label: t("browse.loadMore"), run: status.resume };
  if (status.done && !status.loading) return { kind: "end", label: t("browse.viewerEnd") };
  // 临近末尾自动预读，包括展示本地缓存、等待第一页返回的阶段。
  return { kind: "loading", label: t("browse.viewerNextLoading") };
}
