import { useCallback, useState } from "react";
import type { BrowserCard } from "../wall/Wall";

// 顶栏下只有一个看图的位置。框选是打开参考图的方式，关图时不必另行复位。
type View = { kind: "image" | "crop"; card: BrowserCard } | { kind: "capture"; id: string };

export function useWallHost(showCaptures: boolean) {
  const [host, attach] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<View | null>(null);
  const capture = view?.kind === "capture";
  if (capture && !showCaptures) setView(null);
  const openReference = useCallback((card: BrowserCard | null) => setView(card && { kind: "image", card }), []);
  const showCapture = useCallback((id: string | null) => setView(id === null ? null : { kind: "capture", id }), []);
  return {
    host,
    attach,
    viewing: capture ? null : (view?.card ?? null),
    viewCrop: view?.kind === "crop",
    openReference,
    openCrop: (card: BrowserCard) => setView({ kind: "crop", card }),
    preview: { host: view && !capture ? null : host, id: capture ? view.id : null, onChange: showCapture },
  };
}

/**
 * 有截图请求时让开图片墙上盖着的东西（查看器与来源面板），截图侧栏才看得见。
 * 在渲染中比较：请求到的这一帧就不再画查看器。
 */
export function useClearForCaptureRequest(request: unknown, clear: () => void) {
  const [handled, setHandled] = useState(request);
  if (handled !== request) {
    setHandled(request);
    if (request) clear();
  }
}
