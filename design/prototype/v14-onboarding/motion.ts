const quiet = matchMedia("(prefers-reduced-motion: reduce)");
const still = new URLSearchParams(location.search).has("still");
/** 系统关了动画，或截图时加了 `still`：全部直接到终态。 */
export const instant = () => quiet.matches || still;
/** 关了动画也留一小会儿，让上一步先画到屏幕上。 */
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, instant() ? Math.min(ms, 40) : ms));
