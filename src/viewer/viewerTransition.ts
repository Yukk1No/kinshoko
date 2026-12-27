import { createContext, use } from "react";
import type { ViewerFlightAttr, ViewerPlaced } from "./ViewerFlight";

/**
 * 查看器层交给它里面那个查看器的开合状态（#1103）。外壳读 `attr` 与 `back`，Adapter 读 `hideImage` 并报 `onPlaced`；
 * 不在查看器层里的查看器（测试、以后不要开合的地方）读到 null，直接显示。
 */
export type ViewerTransition = {
  attr: ViewerFlightAttr | undefined;
  /** 飞行元素正代替原图，或这一项被封住：查看区不显示原图。 */
  hideImage: boolean;
  /** 报告图此刻的位置与位图状态，飞行元素据此起落。 */
  onPlaced: (placed: ViewerPlaced) => void;
  /** 画师按返回：外壳在调宿主的 onBack 之前调用，查看器才飞回格子。 */
  back: (bitmap: ViewerPlaced | null) => void;
  /** 查看器没能显示时调用：打开的飞行当场收掉，不盖住恢复界面的按钮。 */
  stop: () => void;
};

export const ViewerTransitionContext = createContext<ViewerTransition | null>(null);

export const useViewerTransition = () => use(ViewerTransitionContext);
