import { useCallback, useState } from "react";

const KEY = "kinshoko.sidebar.pinned";

/** 侧栏固定着没有；没固定的侧栏启动时收在把手里，所以主窗口拿它当侧栏开着的初值。 */
export function loadPanePinned(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

/**
 * 工作区侧栏固定（并排在墙边）还是抽屉（收成把手，点开盖在图片墙上）。记在本机，重开程序还在；新装时固定。
 * 开合的规则在 `usePaneFold`（paneFit.ts）。
 */
export function usePanePinned(): [boolean, (pinned: boolean) => void] {
  const [pinned, setPinned] = useState(loadPanePinned);
  const change = useCallback((next: boolean) => {
    setPinned(next);
    try {
      localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      // 忽略失败：存不下也照样切换，只是重开后回到固定。
    }
  }, []);
  return [pinned, change];
}
