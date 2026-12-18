import { useCallback, useLayoutEffect, useState } from "react";
import { isNarrow, useWidth } from "../shell/paneFit";
import type { BrowserCard } from "../wall/Wall";

// 顶栏下只有一个看图的位置。框选是打开参考图的方式，关图时不必另行复位。
type View = { kind: "image" | "crop"; card: BrowserCard } | { kind: "capture"; id: string };

export function useWallHost(showCaptures: boolean, onPaneOpen: (open: boolean) => void, panePinned = true) {
  const [appBody, setAppBody] = useState<HTMLDivElement | null>(null);
  const bodyWidth = useWidth(appBody);
  const [host, attach] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<View | null>(null);
  const capture = view?.kind === "capture";
  if (capture && !showCaptures) setView(null);
  // 放不下侧栏与大图时，或侧栏是盖在墙上的抽屉时，先给大图让位。画师仍能主动展开侧栏换图。
  const narrowPreview = capture && (!panePinned || isNarrow(bodyWidth, 0));
  useLayoutEffect(() => {
    if (narrowPreview) onPaneOpen(false);
  }, [narrowPreview, onPaneOpen]);
  const openReference = useCallback((card: BrowserCard | null) => setView(card && { kind: "image", card }), []);
  const showCapture = useCallback((id: string | null) => setView(id === null ? null : { kind: "capture", id }), []);
  return {
    appBody,
    setAppBody,
    bodyWidth,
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
