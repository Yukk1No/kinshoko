import { useEffect, useRef, useState, type DragEvent } from "react";
import { acceptsDrag } from "../library/SidebarPane";
import { SPRING_OPEN_MS } from "../library/WorkspacePane";

/**
 * 侧栏是抽屉时，拖着图片悬停在把手上约 0.6 秒，抽屉自己抽出来，图能放进文件夹（与折起的图库同一种弹簧展开）。
 * 这样抽出来的抽屉在放下或取消拖动后收回。返回挂在把手上的拖动事件。
 */
export function useHandleSpring(open: boolean, onPaneOpen: (open: boolean) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sprung, setSprung] = useState(false);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (!sprung) return;
    // 放进文件夹（drop）或拖到别处松手、按 Esc（dragend）：这一趟拖动结束，抽屉收回。
    const end = () => {
      setSprung(false);
      onPaneOpen(false);
    };
    window.addEventListener("drop", end);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("drop", end);
      window.removeEventListener("dragend", end);
    };
  }, [sprung, onPaneOpen]);
  return {
    onDragEnter: (e: DragEvent) => {
      if (open || timer.current || !acceptsDrag(e)) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        setSprung(true);
        onPaneOpen(true);
      }, SPRING_OPEN_MS);
    },
    onDragLeave: stop,
  };
}
