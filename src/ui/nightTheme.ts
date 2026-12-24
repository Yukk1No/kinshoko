import { useSyncExternalStore } from "react";

const NIGHT_QUERY = "(prefers-color-scheme: dark)";

/** 此刻是不是夜间。跟随系统；`<html data-theme>` 写明日夜时以它为准，与 tokens.css 一致。 */
const nightNow = () => {
  const { theme } = document.documentElement.dataset;
  return theme === "dark" || (theme !== "light" && window.matchMedia(NIGHT_QUERY).matches);
};

function subscribe(onChange: () => void) {
  const query = window.matchMedia(NIGHT_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** 夜间时为真，随系统设置变化。只给用不了 `light-dark()` 的地方：画布里的颜色。 */
export function useNight(): boolean {
  return useSyncExternalStore(subscribe, nightNow);
}
