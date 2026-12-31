/**
 * 资料库查看器“这张图的位图状态”的唯一持有者（#323）：已换上的来源、派生图替身、读取失败、重试次数与缩放中请求的宽度。
 * 不依赖 React 与 DOM；`useViewerSource` 只经 `stepSource` 改它。
 *
 * 调用方得到的保证：
 * - 状态按图像身份 `key` 记。别的图迟到的解码完成、读取失败与替身读完一律不收，不会带到当前图上；换图时整份重置，
 *   重试次数也随图归零。
 * - 静止时看到的位图只来自 ADR-0005 的两条显示路（1:1 与放大读 `full`，缩小读精确尺寸的 `fit-N`），替身遵守
 *   ADR-0010（只临时顶上、精确来源失败时撤掉）。这两条约束只在这里与 `useViewerSource` 里判断，显示模块不另做。
 */

/** 一张图的来源状态；`key` 是图像身份 `${libraryId}/${cardId}`，别的图的事件一律不收。 */
export type SourceState = {
  key: string;
  /** 最近解码完、已换上的来源地址。 */
  loaded: string | null;
  /** 最近换上的缩小派生图（fit-N）；`ready`：常驻的替身元素已读完，能顶上。 */
  derived: { src: string; ready: boolean } | null;
  /** 最近一次读取失败的来源地址。 */
  failed: string | null;
  /** 画师按“重试”的次数，作为地址后缀。 */
  retry: number;
  /** 缩放中最近一次请求的来源宽度。 */
  requestedPx: number;
};

export type SourceEvent =
  | { kind: "decoded"; key: string; src: string; original: boolean }
  | { kind: "failed"; key: string; src: string }
  | { kind: "standInLoaded"; key: string; src: string }
  | { kind: "retried"; key: string }
  | { kind: "requested"; key: string; px: number };

/** 刚打开或刚换到的一张图：什么都还没读，按 `px` 请求。 */
export function initialSource(key: string, px: number): SourceState {
  return { key, loaded: null, derived: null, failed: null, retry: 0, requestedPx: px };
}

/**
 * 纯转换。`event.key !== state.key` 时原样返回 `state`：迟到的事件不改当前图。
 * 事件没带来变化时也返回同一个对象，React 不重新渲染。
 */
export function stepSource(state: SourceState, event: SourceEvent): SourceState {
  if (event.key !== state.key) return state;
  switch (event.kind) {
    case "decoded":
      return {
        ...state,
        loaded: event.src,
        failed: state.failed === event.src ? null : state.failed,
        derived: event.original ? state.derived : { src: event.src, ready: false },
      };
    case "standInLoaded":
      if (state.derived?.src !== event.src || state.derived.ready) return state;
      return { ...state, derived: { src: event.src, ready: true } };
    case "failed":
      return state.failed === event.src ? state : { ...state, failed: event.src };
    case "retried":
      return { ...state, retry: state.retry + 1 };
    case "requested":
      return state.requestedPx === event.px ? state : { ...state, requestedPx: event.px };
  }
}
