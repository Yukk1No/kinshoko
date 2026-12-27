import { useEffect, useState } from "react";
import type { ImageCard } from "../bindings/ImageCard";
import { displayScaledUrl, displayUrl } from "../ipc";
import { initialSource, type SourceEvent, stepSource } from "./viewerSource";

/** 查看器此刻该显示什么：展示快照与语义入口。调用方只读快照、只调入口，不直接改来源状态。 */
export type ViewerSource = {
  /** 精确来源（缩放中为当前请求的来源）的地址，带重试后缀。 */
  src: string;
  /** `src` 已解码换上。 */
  ready: boolean;
  /** 精确来源读取失败：只显示错误，不留替身。 */
  failed: boolean;
  /** 截图来源资格：精确来源已解码换上，且没有失败。 */
  exactShown: boolean;
  /** 最近一次读取失败的来源地址；变化时调用方重新确认这张图还在。 */
  lastFailure: string | null;
  /** 常驻的派生图替身元素；`shown`：此刻由它顶替显示。没有可挂的派生图时为 null。 */
  derived: { src: string; shown: boolean } | null;
  /** 派生图顶不上时临时顶上的上一张已换上位图；`original`：放大时是否按像素画。 */
  lastStandIn: { src: string; original: boolean } | null;
  /** `<img>` 的 load：在这里 decode，解码完（或 decode 失败）才换上；元素已被换掉时不回写。 */
  sourceLoaded: (image: HTMLImageElement, src: string) => void;
  sourceFailed: (src: string) => void;
  standInLoaded: (src: string) => void;
  retry: () => void;
};

/**
 * 查看器显示哪张位图：缩放停手后才换的精确来源、换来源期间的替身，以及读取失败（#128）。
 * 状态是一份 `SourceState`，按图像身份记，只经 `stepSource` 改：换图时整份重置，别的图迟到的事件不改当前图（#323）。
 */
export function useViewerSource({
  libraryId,
  card,
  mode,
  physicalWidth,
}: {
  libraryId: string;
  card: Omit<ImageCard, "thumbnail"> & Partial<Pick<ImageCard, "thumbnail">>;
  mode: "fit" | "pixels" | "zoom";
  physicalWidth: number;
}): ViewerSource {
  const cardKey = `${libraryId}/${card.id}`;
  const desiredPx = Math.min(physicalWidth, card.width);
  const [stored, setStored] = useState(() => initialSource(cardKey, desiredPx));
  // 换图时在渲染期间按新图重置（React 文档“prop 变化时调整状态”），换图那一帧画不出上一张图。
  // 重置宽度取 desiredPx：缩放中换图仍是 zoom，新图要立刻按自己的尺寸请求，而不是去读原图。
  const state = stored.key === cardKey ? stored : initialSource(cardKey, desiredPx);
  if (state !== stored) setStored(state);
  const step = (event: SourceEvent) => setStored((s) => stepSource(s, event));
  const { loaded, failed: failedSrc, retry, requestedPx } = state;
  // 舞台首次测量前，fit 宽度占位为 1，图片元素还没挂载，不能等它读完才请求实测宽度。
  const immediate = mode === "pixels" || (mode === "fit" && requestedPx === 1 && loaded === null && failedSrc === null);
  const sourcePx = immediate ? desiredPx : requestedPx;
  const exactSource = sourcePx === desiredPx;
  // 1:1 与放大走 Library::display（原图或原尺寸 sdr 派生图）；缩小走精确尺寸派生图。从不直接读原文件。
  const originalUrl = displayUrl(libraryId, card.id);
  const isOriginal = (address: string) => address.startsWith(originalUrl);
  const address = sourcePx >= card.width ? originalUrl : displayScaledUrl(libraryId, card.id, sourcePx);
  const src = address + (retry ? `?retry=${retry}` : "");
  // WebView2 不取消被换掉的请求，每张派生图都要整图解码；同一时刻只等一张，否则快速缩放时积压，迟迟出不了图。
  const sourcePending = loaded !== src && failedSrc !== src;
  // 拖动窗口或连续缩放时只在停手 120 ms 后换来源（#128），原图也一样：大图第一次上屏要整张解码上传，放在手势中间会卡一帧。
  // 每一格缩放都重新计时（100% 以上 desiredPx 不变，要看 physicalWidth）。期间已读完的位图按当前尺寸临时缩放显示，
  // 画面跟手；精确来源读完才换上，静止时看到的仍只来自 ADR-0005 的两条路。
  // biome-ignore lint/correctness/useExhaustiveDependencies: physicalWidth 与 cardKey 是重新计时的信号；step 每次渲染都是新函数
  useEffect(() => {
    if (immediate) {
      step({ kind: "requested", key: cardKey, px: desiredPx });
      return;
    }
    if (requestedPx === desiredPx || sourcePending) return;
    const timer = window.setTimeout(() => step({ kind: "requested", key: cardKey, px: desiredPx }), 120);
    return () => window.clearTimeout(timer);
  }, [desiredPx, physicalWidth, immediate, requestedPx, sourcePending, cardKey]);
  const ready = loaded === src;
  const failed = exactSource && failedSrc === src;
  /**
   * 替身（#128）：精确来源还没就绪时临时顶上的位图，按当前位置与尺寸显示。缩到 100% 以下优先用最近的缩小派生图——
   * 让 Chromium 每帧把整张大原图重采样到新尺寸，一帧要 50～140 ms（8000 px 实测）。派生图替身的元素一直挂着（隐藏），
   * 要用时已经读完；读完之前由最近读完的位图当替身。精确来源读取失败时不留替身，只显示错误。
   */
  const derived = state.derived !== null && state.derived.src !== src ? state.derived : null;
  const derivedStandIn =
    derived !== null &&
    derived.ready &&
    !failed &&
    !(ready && exactSource) &&
    (desiredPx < card.width || (!ready && loaded === derived.src));
  const lastStandIn = !ready && !derivedStandIn && !failed ? loaded : null;
  return {
    src,
    ready,
    failed,
    exactShown: exactSource && ready && failedSrc !== src,
    lastFailure: failedSrc,
    derived: derived && { src: derived.src, shown: derivedStandIn },
    lastStandIn: lastStandIn === null ? null : { src: lastStandIn, original: isOriginal(lastStandIn) },
    sourceLoaded: (image, loadedSrc) => {
      // 记下调用时是哪张图：解码迟到时图已换走，事件按这张图派发，stepSource 不收。
      const event: SourceEvent = { kind: "decoded", key: cardKey, src: loadedSrc, original: isOriginal(loadedSrc) };
      // 解码完再换上，换图那一帧不空白；同一张图里已被换掉的缩放元素不再回写。
      const done = () => {
        if (image.isConnected) step(event);
      };
      image.decode().then(done, done);
    },
    sourceFailed: (failedAt) => step({ kind: "failed", key: cardKey, src: failedAt }),
    standInLoaded: (loadedAt) => step({ kind: "standInLoaded", key: cardKey, src: loadedAt }),
    retry: () => step({ kind: "retried", key: cardKey }),
  };
}
