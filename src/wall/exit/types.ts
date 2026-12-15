// 图片墙删除离场动效的共享类型与精确参数常量（#181）。
import type { ScheduledReflowInput } from "../core";
import type { RemovalIntent } from "../wallShared";

/** 移入回收站同时播放 WebGL2 Peel 主动效的并发上限；第 4 张起降级为淡出微缩。 */
export const MAX_PEEL_CONCURRENT = 3;
/** 单次离场最多采集的可见卡片副本数；超过的项（及屏外项）直接移走。 */
export const MAX_EXIT_GHOSTS = 40;
/** Peel 揭离阶段时长（ms）。 */
export const PEEL_RELEASE_MS = 620;
/** Peel 完整演出总时长（ms，含 0.62s 揭离与 0.58s 飞离淡出）。 */
export const PEEL_TOTAL_MS = 1200;
/** 残留背胶在脱离后消散时长（ms）。 */
export const PEEL_GLUE_FADE_MS = 300;
/** Peel 触发后延迟启动 FLIP 空位收拢的时间（ms）。 */
export const PEEL_REFLOW_DELAY_MS = 640;
/** Peel 延迟 FLIP 空位收拢默认时长（ms，运行时优先读 `--t-exit-settle`）。 */
export const PEEL_REFLOW_DURATION_MS = 520;
/** 预约重排有效期（ms）。 */
export const PEEL_REFLOW_EXPIRES_MS = 1500;
/** 降级淡出默认时长（ms，运行时优先读 `--t-pop`）。 */
export const FADE_DURATION_FALLBACK_MS = 220;
/** Peel 网格单元尺寸（CSS px）。 */
export const MESH_CELL_PX = 5;
/** 模切白边宽度（CSS px）。 */
export const DIE_CUT_PX = 6;
/** 透视焦距（CSS px）。 */
export const PERSPECTIVE_PX = 1400;
/** Peel 邻居最大拉扯基数（CSS px，乘尺寸系数 k 与 1 / |d|）。 */
export const NEIGHBOR_PULL_PX = 6;

export type Rgb = readonly [number, number, number];

/** 从 `.wall-host` 解析一次的日夜色彩上下文。 */
export type ExitTheme = {
  dark: boolean;
  /** `--surface` 归一化 RGB [0..1]，用于贴纸背面温暖纸色。 */
  surfaceRgb: Rgb;
  /** `--card` 解析后的 CSS 颜色，用于快照底色。 */
  cardCss: string;
  /** `--veil` 解析后的 CSS 颜色，用于安全模式 92% 遮蔽层。 */
  veilCss: string;
};

/** 触发删除的入口方位，用于决定起撕角镜像以尽量让飞边留在屏内。 */
export type ExitTriggerHint = {
  x?: number;
  y?: number;
  side?: "left" | "right";
};

/** 兄弟角标（`[data-wall-control=id]`）的同步退场快照。 */
export type BadgeSnapshot = {
  clone: HTMLElement;
  x: number;
  y: number;
  width: number;
  height: number;
  baseTransform: string;
};

/** 卡片在卸载前同步采集的视觉快照。 */
export type CardSnapshot = {
  id: string;
  /** 相对 `.wall-host` 左上角的几何位置（CSS px）。 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 计算后的圆角半径（CSS px）。 */
  radius: number;
  /** 连续圆角超椭圆指数 n（`|x|^n + |y|^n = 1`；普通圆角为 2，superellipse(1.25) 为 2^1.25）。 */
  cornerExponent: number;
  /** 是否处于安全模式遮蔽态（快照必须保留 14px 模糊与 92% `--veil`）。 */
  veiled: boolean;
  /** 以 2x / devicePixelRatio 绘制好的离屏 2D 快照画布。 */
  canvas: HTMLCanvasElement;
  /** 关联的可见兄弟角标，随卡片同步退场不残留原地。 */
  badges: BadgeSnapshot[];
};

/** 卸载前采集的未重排相邻卡片候选。 */
export type NeighborCandidate = {
  id: string;
  el: HTMLElement;
  /** 相对 `.wall-host` 的中心坐标（CSS px）。 */
  cx: number;
  cy: number;
  /** 卸载前的布局行内定位，用于在布局提交后确认该卡是否未重排。 */
  prevLeft: string;
  prevTop: string;
};

export type ExitPlayOptions = {
  ids: readonly string[];
  intent: RemovalIntent;
  scroller: HTMLElement | null;
  viewerOpen?: boolean;
  trigger?: ExitTriggerHint | null;
  scheduleReflow?: (timing: ScheduledReflowInput | null) => void;
};

export type ExitFxController = {
  play: (options: ExitPlayOptions) => void;
  cancel: (ids: readonly string[]) => void;
  cancelAll: () => void;
  dispose: () => void;
  /** 测试与调试只读统计。 */
  stats: () => {
    activePeels: number;
    activeFades: number;
    activeNeighbors: number;
    rafRunning: boolean;
  };
};
